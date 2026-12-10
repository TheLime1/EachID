import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { agentClients, agentTokens } from "./schema";
import type { Database } from "./types";

const issuer = "https://api.eachid.dev";
const profile = issuer + "/v1/agent-profile";
const scope = "agent:profile";
const lifetime = 600;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");
const registration = z.object({
  client_name: z.string().trim().min(1).max(100),
  grant_types: z.tuple([z.literal("client_credentials")]).optional(),
  response_types: z.array(z.never()).max(0).optional(),
  token_endpoint_auth_method: z.literal("client_secret_basic").optional(),
  scope: z.literal(scope).optional(),
});
const resourceMetadata = {
  resource: profile,
  authorization_servers: [issuer],
  scopes_supported: [scope],
  bearer_methods_supported: ["header"],
  resource_documentation: "https://eachid.dev/auth.md",
};

export function agentAccountRoutes(db: Database) {
  const router = new Hono();
  router.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer,
      registration_endpoint: issuer + "/oauth/register",
      token_endpoint: issuer + "/oauth/token",
      grant_types_supported: ["client_credentials"],
      response_types_supported: [],
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
      scopes_supported: [scope],
      service_documentation: "https://eachid.dev/auth.md",
    }),
  );
  router.get("/.well-known/oauth-protected-resource/v1/agent-profile", (c) =>
    c.json(resourceMetadata),
  );

  router.post("/oauth/register", async (c) => {
    if (!/^application\/json(?:;|$)/i.test(c.req.header("Content-Type") ?? ""))
      return c.json({ error: "invalid_client_metadata" }, 415);
    const input = registration.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: "invalid_client_metadata" }, 400);
    const secret = newSecret();
    const [client] = await db.transaction(async (tx) => {
      // Bound anonymous writes across all Railway replicas.
      await tx.execute(sql`select pg_advisory_xact_lock(124550, 2)`);
      const [recent] = await tx
        .select({ n: count() })
        .from(agentClients)
        .where(gt(agentClients.createdAt, sql`now() - interval '1 minute'`));
      if (recent.n >= 60) return [];
      return tx
        .insert(agentClients)
        .values({ name: input.data.client_name, secretDigest: digest(secret) })
        .returning({ id: agentClients.id, createdAt: agentClients.createdAt });
    });
    if (!client) {
      c.header("Retry-After", "60");
      return c.json({ error: "temporarily_unavailable" }, 429);
    }
    return c.json(
      {
        client_id: client.id,
        client_name: input.data.client_name,
        client_secret: secret,
        client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
        client_secret_expires_at: 0,
        grant_types: ["client_credentials"],
        response_types: [],
        token_endpoint_auth_method: "client_secret_basic",
        scope,
      },
      201,
    );
  });
  router.post("/oauth/token", async (c) => {
    if (
      !/^application\/x-www-form-urlencoded(?:;|$)/i.test(
        c.req.header("Content-Type") ?? "",
      )
    )
      return c.json({ error: "invalid_request" }, 400);
    const form = new URLSearchParams(await c.req.text());
    if (form.get("grant_type") !== "client_credentials")
      return c.json({ error: "unsupported_grant_type" }, 400);
    if (form.has("scope") && form.get("scope") !== scope)
      return c.json({ error: "invalid_scope" }, 400);
    const resources = form.getAll("resource");
    if (
      resources.some(
        (resource) => resource !== profile && resource !== "https://eachid.dev",
      )
    )
      return c.json({ error: "invalid_target" }, 400);
    const basic = /^Basic ([a-zA-Z0-9+/]+=*)$/i.exec(
      c.req.header("Authorization") ?? "",
    );
    const parts =
      basic && Buffer.from(basic[1], "base64").toString().split(":");
    const [id, secret] = parts ?? [];
    const [client] =
      parts?.length === 2 &&
      z.uuid().safeParse(id).success &&
      secret?.length === 43
        ? await db.select().from(agentClients).where(eq(agentClients.id, id))
        : [];
    if (
      !client ||
      !timingSafeEqual(
        Buffer.from(client.secretDigest),
        Buffer.from(digest(secret)),
      )
    ) {
      c.header("WWW-Authenticate", 'Basic realm="EachID agents"');
      return c.json({ error: "invalid_client" }, 401);
    }
    const token = "eachid_at_" + newSecret();
    const issued = await db.transaction(async (tx) => {
      const locked = await tx
        .select({ id: agentClients.id })
        .from(agentClients)
        .where(eq(agentClients.id, id))
        .for("update");
      if (!locked.length) return false;
      await tx
        .delete(agentTokens)
        .where(
          and(
            eq(agentTokens.clientId, id),
            lte(agentTokens.expiresAt, new Date()),
          ),
        );
      const [active] = await tx
        .select({ n: count() })
        .from(agentTokens)
        .where(eq(agentTokens.clientId, id));
      if (active.n >= 60) return false;
      await tx.insert(agentTokens).values({
        clientId: id,
        digest: digest(token),
        expiresAt: new Date(Date.now() + lifetime * 1000),
      });
      return true;
    });
    if (!issued) {
      c.header("Retry-After", String(lifetime));
      return c.json({ error: "temporarily_unavailable" }, 429);
    }
    return c.json({
      access_token: token,
      token_type: "Bearer",
      expires_in: lifetime,
      scope,
    });
  });
  router.on(["GET", "DELETE"], "/v1/agent-profile", async (c) => {
    const token = /^Bearer (eachid_at_[\w-]{43})$/i.exec(
      c.req.header("Authorization") ?? "",
    );
    const [client] = token
      ? await db
          .select({
            client_id: agentClients.id,
            client_name: agentClients.name,
            created_at: agentClients.createdAt,
          })
          .from(agentTokens)
          .innerJoin(agentClients, eq(agentTokens.clientId, agentClients.id))
          .where(
            and(
              eq(agentTokens.digest, digest(token[1])),
              gt(agentTokens.expiresAt, new Date()),
            ),
          )
      : [];
    if (!client) {
      c.header(
        "WWW-Authenticate",
        'Bearer resource_metadata="' +
          issuer +
          '/.well-known/oauth-protected-resource/v1/agent-profile", scope="' +
          scope +
          '"',
      );
      return c.json({ error: "invalid_token" }, 401);
    }
    if (c.req.method === "DELETE") {
      await db
        .delete(agentClients)
        .where(eq(agentClients.id, client.client_id));
      return c.body(null, 204);
    }
    return c.json({ ...client, scope });
  });
  return router;
}

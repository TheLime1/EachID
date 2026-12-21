import { createHash, randomBytes } from "node:crypto";
import { reverificationError } from "@clerk/backend/internal";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { Hono, type ErrorHandler } from "hono";
import { z } from "zod";
import { recordActivity } from "./history";
import { idParam, readJson } from "./request";
import { vaultKeys as keys, workspaces } from "./schema";
import type { AppEnv, Database } from "./types";
import { vaultRoutes } from "./vault";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
type Management = AppEnv & {
  Bindings: {
    session: { recentlyVerified?: boolean };
    dashboard?: boolean;
    mcp?: boolean;
  };
};
const definition = z.strictObject({
  name: z.string().trim().min(1).max(60),
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
  reveal: z.boolean().default(false),
  save: z.boolean().default(false),
});

const proof = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const approval = z.strictObject({ challenge: proof });
const pendingDigest = (code: string, challenge: string) =>
  digest("local-codex:" + code + ":" + challenge);

// The browser receives only a short-lived code. The loopback client must
// prove that it initiated the request. One atomic update consumes the code.
export async function exchangeLocalCode(db: Database, request: Request) {
  const { code, verifier } = await readJson(request, z.strictObject({ code: proof, verifier: proof }));
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const token = "eid_vlt_" + randomBytes(32).toString("base64url");
  const [grant] = await db.update(keys).set({
    digest: digest(token), suffix: token.slice(-4), reveal: true,
    expiresAt: sql`now() + interval '90 days'`,
  }).where(and(
    eq(keys.digest, pendingDigest(code, challenge)), eq(keys.localBot, true),
    eq(keys.reveal, false), eq(keys.save, false), gt(keys.expiresAt, sql`now()`),
  )).returning({ expiresAt: keys.expiresAt });
  const headers = { "Cache-Control": "private, no-store" };
  return grant ? Response.json({ token, ...grant }, { headers }) :
    Response.json({ error: "Pairing expired or invalid" }, { status: 400, headers });
}

export function vaultKeyManagement(db: Database) {
  const api = new Hono<Management>();
  api.use("*", async (c, next) => {
    if (!c.env.dashboard) return c.notFound();
    if (c.env.mcp || !c.env.session)
      return c.json({ error: "Personal workspace session required" }, 403);
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  api.get("/", async (c) =>
    c.json(
      await db
        .select({
          id: keys.id,
          name: keys.name,
          suffix: keys.suffix,
          localBot: keys.localBot,
          reveal: keys.reveal,
          save: keys.save,
          createdAt: keys.createdAt,
          expiresAt: keys.expiresAt,
          lastUsedAt: keys.lastUsedAt,
        })
        .from(keys)
        .where(eq(keys.workspaceId, c.get("workspaceId")))
        .orderBy(desc(keys.createdAt)),
    ),
  );
  api.post("/", async (c) => {
    const input = await readJson(c.req.raw, z.union([definition, approval]));
    const challenge = "challenge" in input ? input.challenge : null;
    const { days, ...settings } = "challenge" in input
      ? { days: 90, localBot: true, name: "Local Codex", reveal: false, save: false }
      : input;
    if (!c.env.session.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const workspaceId = c.get("workspaceId");
    const token = (challenge ? "" : "eid_vlt_") + randomBytes(32).toString("base64url");
    const created = await db.transaction(async (tx) => {
      await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for("update");
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(keys)
        .where(
          and(
            eq(keys.workspaceId, workspaceId),
            gt(keys.expiresAt, new Date()),
          ),
        );
      if (count.n >= 20) return null;
      const [row] = await tx
        .insert(keys)
        .values({
          workspaceId,
          ...settings,
          digest: challenge ? pendingDigest(token, challenge) : digest(token),
          suffix: challenge ? "----" : token.slice(-4),
          expiresAt: new Date(Date.now() + (challenge ? 120_000 : days * 86400000)),
        })
        .returning({ id: keys.id, expiresAt: keys.expiresAt });
      return row;
    });
    if (!created)
      return c.json(
        { error: "Revoke an active key before creating another." },
        409,
      );
    return challenge ? c.json({ code: token }, 201) : c.json({ ...created, token }, 201);
  });
  api.delete("/:id", async (c) => {
    const [row] = await db
      .delete(keys)
      .where(
        and(
          eq(keys.workspaceId, c.get("workspaceId")),
          eq(keys.id, idParam(c.req.param("id"))),
        ),
      )
      .returning({ id: keys.id });
    return row ? c.body(null, 204) : c.json({ error: "Key not found" }, 404);
  });
  return api;
}

// Isolated router. A key never acquires a user session or enters the workspace router.
export function vaultKeyAccess(db: Database, onError: ErrorHandler, credentialKek: CryptoKey) {
  const api = new Hono<AppEnv & { Bindings: { vaultReveal?: boolean; localBot?: boolean } }>();
  api.onError(onError);
  api.use("*", async (c, next) => {
    const token = c.req.header("Authorization")!.slice(7);
    if (!/^eid_vlt_[a-zA-Z0-9_-]{43}$/.test(token))
      return c.json({ error: "Invalid API token" }, 401);
    const [key] = await db
      .select({
        id: keys.id,
        workspace: keys.workspaceId,
        localBot: keys.localBot,
        reveal: keys.reveal,
        save: keys.save,
      })
      .from(keys)
      .where(
        and(eq(keys.digest, digest(token)), gt(keys.expiresAt, sql`now()`)),
      );
    if (!key) return c.json({ error: "Invalid API token" }, 401);
    const { method, path } = c.req;
    const list =
      method === "GET" && path === "/v1/vault";
    const read =
      (!key.localBot && method === "GET" && /^\/v1\/vault\/[a-f0-9-]{36}$/i.test(path)) ||
      (method === "POST" && path === "/v1/vault/reveal");
    const save = !key.localBot && method === "POST" && path === "/v1/vault";
    if (
      (c.req.header("X-EachID-Workspace") &&
        c.req.header("X-EachID-Workspace") !== "personal") ||
      !(list || (read && key.reveal) || (save && key.save))
    )
      return c.json(
        { error: "Outside the permissions of this API token" },
        403,
      );
    c.set("workspaceId", key.workspace);
    c.env.vaultReveal = key.reveal;
    c.env.localBot = key.localBot;
    await db
      .update(keys)
      .set({ lastUsedAt: new Date() })
      .where(eq(keys.id, key.id));
    await next();
    await recordActivity(
      db,
      c,
      "vault-key:" + key.id,
      list ? "list_vault" : undefined,
    ).catch(() => console.error("Vault activity recording failed"));
  });
  api.route("/v1/vault", vaultRoutes(db, credentialKek));
  return api;
}

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, inArray } from "drizzle-orm";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { importVaultKey } from "./crypto";
import * as schema from "./schema";

const { domains, identities, messages, vaultEntries, workspaces } = schema;
const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)("Postgres workspace API", () => {
  const suffix = crypto.randomUUID();
  const owner = `org_test_a_${suffix}`;
  const other = `org_test_b_${suffix}`;
  const hostname = `${suffix}.example.test`;
  const address = `inbox@${hostname}`;
  const ingestSecret = crypto.randomUUID();
  const sql = postgres(testUrl ?? "", { max: 2 });
  const db = drizzle(sql, { schema });
  let app: ReturnType<typeof createApp>;
  const request = (
    path: string,
    token: string,
    method = "GET",
    body?: unknown,
  ) =>
    app.request(path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    const options = {
      migrationsFolder: fileURLToPath(
        new URL("../migrations/", import.meta.url),
      ),
    };
    await migrate(db, options);
    await migrate(db, options);
    app = createApp({
      db,
      origins: ["https://eachid.example"],
      frontendOrigin: "https://eachid.example",
      kek: await importVaultKey(
        Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
          "base64",
        ),
      ),
      ingestSecret,
      authenticate: async (r) => {
        const token = r.headers.get("Authorization")?.slice(7);
        if (token === "member") return { orgId: owner, orgRole: "org:member" };
        if (token === "owner" || token === "other")
          return {
            orgId: token === "owner" ? owner : other,
            orgRole: "org:admin",
          };
        return null;
      },
    });
  });

  afterAll(async () => {
    try {
      const ids = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(inArray(workspaces.clerkOrganizationId, [owner, other]));
      await db
        .delete(vaultEntries)
        .where(inArray(vaultEntries.workspaceId, ids));
      await db.delete(identities).where(inArray(identities.workspaceId, ids));
      await db.delete(domains).where(inArray(domains.workspaceId, ids));
      await db
        .delete(workspaces)
        .where(inArray(workspaces.clerkOrganizationId, [owner, other]));
    } finally {
      await sql.end();
    }
  });

  test("agents can register without a user, access only their profile and revoke all issued tokens", async () => {
    const created = await app.request("/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "CI agent" }),
    });
    expect(created.status).toBe(201);
    const client = await created.json();
    const issue = (scope: string, secret = client.client_secret) =>
      app.request("/oauth/token", {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(client.client_id + ":" + secret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: "client_credentials", scope }),
      });
    try {
      expect((await issue("workspace")).status).toBe(400);
      expect((await issue("agent:profile", "invalid")).status).toBe(401);
      const issued = await issue("agent:profile");
      expect(issued.status).toBe(200);
      const { access_token } = await issued.json();
      expect(
        (await (await request("/v1/agent-profile", access_token)).json())
          .client_id,
      ).toBe(client.client_id);
      expect((await request("/v1/identities", access_token)).status).toBe(401);
      expect(
        (await request("/v1/agent-profile", access_token, "DELETE")).status,
      ).toBe(204);
      expect((await request("/v1/agent-profile", access_token)).status).toBe(
        401,
      );
      expect((await issue("agent:profile")).status).toBe(401);
    } finally {
      await db
        .delete(schema.agentClients)
        .where(eq(schema.agentClients.id, client.client_id));
    }
  });

  test("stores scoped ciphertext, accepts only verified mail, and deduplicates Worker retries", async () => {
    expect((await app.request("/health")).status).toBe(200);
    expect(
      (await app.request("/workspace?token=ignore")).headers.get("Location"),
    ).toBe("https://eachid.example/workspace");
    const newIdentity = { name: "Testing", email: address, agent: "Test" };
    const registered = await request("/v1/domains", "owner", "POST", {
      name: hostname,
    });
    expect(registered.status).toBe(201);
    const { id: domainId } = await registered.json();
    expect(
      (await request("/v1/identities", "owner", "POST", newIdentity)).status,
    ).toBe(422);
    await db
      .update(domains)
      .set({ verifiedAt: new Date() })
      .where(eq(domains.id, domainId));
    expect(
      (await request("/v1/identities", "other", "POST", newIdentity)).status,
    ).toBe(422);
    const created = await request(
      "/v1/identities",
      "owner",
      "POST",
      newIdentity,
    );
    expect(created.status).toBe(201);
    const identity = await created.json();
    expect(await (await request("/v1/identities", "other")).json()).toEqual([]);
    expect(
      (await request("/v1/identities/" + identity.id, "other", "DELETE"))
        .status,
    ).toBe(404);
    const mail = {
      recipient: address,
      sender: "sender@example.test",
      deliveryId: "b".repeat(64),
      subject: "Project notes",
      text: "The private notes",
      truncated: false,
      receivedAt: new Date().toISOString(),
    };
    expect(
      (
        await request("/internal/email", ingestSecret, "POST", {
          ...mail,
          recipient: `other@${hostname}`,
        })
      ).status,
    ).toBe(404);
    const deliveries = await Promise.all([
      request("/internal/email", ingestSecret, "POST", mail),
      request("/internal/email", ingestSecret, "POST", mail),
    ]);
    expect(deliveries.map((r) => r.status).sort()).toEqual([200, 201]);
    const list = await (await request("/v1/messages", "member")).json();
    const inboxPath = "/v1/messages?inbox=" + identity.id;
    expect(await (await request(inboxPath, "member")).json()).toEqual(list);
    expect(await (await request(inboxPath, "other")).json()).toEqual([]);
    expect(
      await (
        await request("/v1/messages?inbox=" + crypto.randomUUID(), "member")
      ).json(),
    ).toEqual([]);
    expect((await request("/v1/messages?inbox=invalid", "member")).status).toBe(
      400,
    );
    expect(list).toHaveLength(1);
    expect(list[0].text).toBeUndefined();
    const messageId = list[0].id;
    expect(
      (await (await request("/v1/messages/" + messageId, "member")).json())
        .text,
    ).toBe(mail.text);
    expect((await request("/v1/messages/" + messageId, "other")).status).toBe(
      404,
    );
    const [stored] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId));
    expect(JSON.stringify(stored)).not.toContain(mail.text);
    // Removing proof immediately stops future deliveries, including new retries.
    await db
      .update(domains)
      .set({ verifiedAt: null })
      .where(eq(domains.id, domainId));
    expect(
      (await request("/internal/email", ingestSecret, "POST", mail)).status,
    ).toBe(404);

    const value = "test-only secret";
    const saved = await request("/v1/vault", "owner", "POST", {
      label: "Service",
      value,
    });
    expect(saved.status).toBe(201);
    const metadata = await saved.json();
    expect(metadata.value).toBeUndefined();
    const [cipher] = await db
      .select()
      .from(vaultEntries)
      .where(eq(vaultEntries.id, metadata.id));
    expect(JSON.stringify(cipher)).not.toContain(value);
    const path = "/v1/vault/" + metadata.id;
    expect((await request("/v1/vault", "member")).status).toBe(403);
    expect((await request(path, "member")).status).toBe(403);
    expect((await request(path, "other")).status).toBe(404);
    expect((await (await request(path, "owner")).json()).value).toBe(value);
    expect((await request(path, "owner", "DELETE")).status).toBe(204);
    expect((await request(path, "owner")).status).toBe(404);
  });
});

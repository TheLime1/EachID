import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { Hono } from "hono";
import postgres from "postgres";
import { verifyWebhook } from "../../../packages/sdk/index";
import { importVaultKey } from "./crypto";
import * as schema from "./schema";
import type { AppEnv } from "./types";
import { publicAddress, webhookRoutes } from "./webhooks";

test("delivery targets must resolve to public IPv4", () => {
  for (const ip of [
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "10.0.2.5",
    "192.168.0.1",
    "172.17.0.1",
    "100.64.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "255.255.255.255",
    "198.18.1.1",
    "not an address",
  ])
    expect(publicAddress(ip)).toBe(false);
  expect(publicAddress("1.1.1.1")).toBe(true);
});

const testUrl = process.env.TEST_DATABASE_URL;
test.skipIf(!testUrl)("owner webhook tests are signed, isolated, rate limited across replicas and independent of real mail", async () => {
  const sql = postgres(testUrl!, { max: 2 });
  const db = drizzle(sql, { schema });
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const kek = await importVaultKey(randomBytes(32).toString("base64"));
  const sent: { body: string; headers: Record<string, string>; url: string }[] = [];
  const receiver = async (url: URL, body: string, headers: Record<string, string>) => {
    sent.push({ url: url.href, body, headers });
    if (sent.length > 1) throw new Error("Sensitive destination details");
    return true;
  };
  type Fixture = AppEnv & { Bindings: { workspace: string; mcp?: boolean } };
  function replica() {
    const app = new Hono<Fixture>();
    app.use("*", async (c, next) => {
      c.set("workspaceId", c.env.workspace);
      c.set("isPersonal", true);
      c.set("isAdmin", true);
      return next();
    });
    app.route("/v1/webhooks", webhookRoutes(db, kek, receiver));
    return app;
  }
  try {
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)),
    });
    await db.insert(schema.workspaces).values([owner, other].map(id => ({ id, clerkUserId: "test-" + id })));
    const [inbox] = await db.insert(schema.identities).values({
      workspaceId: owner, name: "Example", agent: "Example", email: owner + ".test@eachid.email",
    }).returning();
    const api = replica();
    const register = async (identityId?: string) => {
      const response = await api.request("/v1/webhooks", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://events.example.test/private", identityId }),
      }, { workspace: owner });
      expect(response.status).toBe(201);
      return response.json();
    };
    const hook = await register(inbox.id);
    const all = await register();
    const trigger = (id: string, workspace = owner, mcp = false) => replica().request(
      "/v1/webhooks/" + id + "/test", { method: "POST" }, { workspace, mcp },
    );
    expect((await trigger(hook.id, owner, true)).status).toBe(403);
    expect((await trigger(hook.id, other)).status).toBe(404);
    expect((await trigger("invalid")).status).toBe(400);
    expect(sent).toHaveLength(0);
    const responses = await Promise.all([trigger(hook.id), trigger(hook.id)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 429]);
    expect(responses.find(r => r.status === 429)?.headers.get("Retry-After")).toBe("15");
    expect((await trigger(all.id)).status).toBe(429);
    expect(sent).toHaveLength(1);
    const result = await responses.find(r => r.ok)!.json();
    const event = JSON.parse(sent[0].body);
    expect(result).toEqual({ id: event.id, delivered: true });
    expect(event).toEqual({ id: expect.any(String), type: "webhook.test", createdAt: expect.any(String) });
    expect(sent[0].url).toBe("https://events.example.test/private");
    expect(await verifyWebhook(hook.secret, sent[0].body, new Headers(sent[0].headers))).toBe(true);
    const links = await (await api.request("/v1/webhooks", {}, { workspace: owner })).json();
    expect(links).toContainEqual(expect.objectContaining({ id: hook.id, email: inbox.email, last: null }));
    expect(links).toContainEqual(expect.objectContaining({ id: all.id, email: null, last: null }));
    const history = () => db.select().from(schema.activities).where(eq(schema.activities.workspaceId, owner));
    expect(await history()).toEqual([expect.objectContaining({
      id: result.id, success: true, identityId: inbox.id, action: "test_webhook",
    })]);
    await db.update(schema.activities).set({ createdAt: new Date(0) }).where(eq(schema.activities.id, result.id));
    const failed = await trigger(all.id);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("Sensitive destination");
    expect((await trigger(hook.id)).status).toBe(429);
    expect(sent).toHaveLength(2);
    expect(await history()).toContainEqual(expect.objectContaining({
      success: false, identityId: null, action: "test_webhook",
    }));
    expect(await db.select().from(schema.deliveries)
      .where(inArray(schema.deliveries.webhookId, [all.id, hook.id]))).toEqual([]);
    expect(await db.select().from(schema.messages)
      .where(eq(schema.messages.identityId, inbox.id))).toEqual([]);
  } finally {
    try {
      await db.delete(schema.identities).where(eq(schema.identities.workspaceId, owner));
      await db.delete(schema.workspaces).where(inArray(schema.workspaces.id, [owner, other]));
    } finally {
      await sql.end();
    }
  }
});

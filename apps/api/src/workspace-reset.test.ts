import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { resetPersonalWorkspace } from "../scripts/reset-personal-workspace";
import { createApp } from "./app";
import { importVaultKey } from "./crypto";
import { callWorkspaceTool } from "./mcp-tools";
import * as schema from "./schema";

test("agents get an activation link instead of a missing Forward address", async () => {
  for (const name of ["get_forwarding_setup", "resolve_account_context"] as const) {
    const result = await callWorkspaceTool(async () => Response.json({ destination: null, sources: [] }),
      "user", name, { service: "store.test" });
    expect(JSON.parse(result.content[0].text)).toEqual({
      needs: "enable_forwarding", setupUrl: "https://eachid.dev/workspace?view=Agents&forwarding=setup",
    });
  }
});

const url = process.env.TEST_DATABASE_URL;
test.skipIf(!url)("reset is scoped, verifies the preview and leaves Forward off until explicitly enabled", async () => {
  const client = postgres(url!, { max: 2 });
  const db = drizzle(client, { schema });
  const { workspaces, inboxPrefixes, identities, messages, browserJobs, webhooks } = schema;
  const prefix = crypto.randomUUID().replaceAll("-", "");
  const userId = "user_" + prefix;
  const other = userId + "b";
  const target = { prefix, "user-id": userId };
  const destination = prefix + ".forward@eachid.email";
  const ingestSecret = crypto.randomUUID();
  try {
    await migrate(db, { migrationsFolder: import.meta.dir + "/../migrations" });
    const app = createApp({
      db, origins: [], ingestSecret,
      githubUsername: async () => prefix,
      kek: await importVaultKey(Buffer.alloc(32, 1).toString("base64")),
      credentialKek: await importVaultKey(Buffer.alloc(32, 2).toString("base64")),
      authenticate: async () => ({ userId }),
    });
    const request = (path: string, body?: unknown) => app.request("/v1/" + path, {
      headers: { Authorization: "Bearer test", "Content-Type": "application/json" },
      method: body ? "POST" : "GET", body: JSON.stringify(body),
    });
    const deliver = () => app.request("/internal/email", {
      method: "POST", headers: { Authorization: "Bearer " + ingestSecret, "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: destination, sender: "demo@test.example", deliveryId: "a".repeat(64),
        subject: "Forwarded", text: "Test", receivedAt: new Date().toISOString(), truncated: false,
      }),
    });
    expect(await (await request("inbox-prefix")).json()).toMatchObject({ prefix });
    expect((await deliver()).status).toBe(201);
    const [forward] = await db.select().from(identities).where(eq(identities.email, destination));
    const { workspaceId } = forward;
    const [domain] = await db.insert(schema.domains).values({
      workspaceId, name: prefix + ".example.test", challenge: "test",
    }).returning();
    await db.insert(identities).values({
      workspaceId, domainId: domain.id, name: "Test", agent: "Test", email: "work@" + domain.name,
    });
    const [otherWorkspace] = await db.insert(workspaces).values({ clerkUserId: other }).returning();
    const [otherMailbox] = await db.insert(identities).values({
      workspaceId: otherWorkspace.id, email: prefix + "b.work@eachid.email", name: "Work", agent: "Work",
    }).returning();
    await db.insert(browserJobs).values({
      workspaceId, identityId: forward.id, email: destination, task: "benchmark",
      mode: "local", status: "running", phase: "signup", target: "https://example.test/",
      meter: { calls: [], sessions: [], version: "test" }, requestKey: crypto.randomUUID(),
    });
    const hook = { workspaceId, host: "example.test", wrappedKey: "", ciphertext: "", dataIv: "", wrapIv: "" };
    await db.insert(webhooks).values([hook, { ...hook, identityId: forward.id }]);
    await expect(resetPersonalWorkspace(db, { ...target, "user-id": other })).rejects.toThrow("one workspace");
    const preview = await resetPersonalWorkspace(db, target);
    expect(preview.before).toMatchObject({ mailboxes: 2, messages: 1, activeTasks: 1, mailboxHooks: 1 });
    expect(await db.$count(messages, eq(messages.identityId, forward.id))).toBe(1);
    const apply = { ...target, apply: true, "workspace-id": workspaceId, expected: preview.expected };
    await expect(resetPersonalWorkspace(db, { ...apply, "workspace-id": otherWorkspace.id })).rejects.toThrow("mismatch");
    const vaultId = crypto.randomUUID();
    await db.insert(schema.vaultEntries).values({
      id: vaultId, workspaceId, label: "New login", wrappedKey: "", wrapIv: "", dataIv: "", ciphertext: "",
    });
    const occupied = await resetPersonalWorkspace(db, target);
    await expect(resetPersonalWorkspace(db, { ...apply, expected: occupied.expected })).rejects.toThrow("Vault entries remain");
    await db.delete(schema.vaultEntries).where(eq(schema.vaultEntries.id, vaultId));
    expect((await request("forwarding/sources", { email: "user@example.test", services: [] })).status).toBe(200);
    await expect(resetPersonalWorkspace(db, apply)).rejects.toThrow("preview changed");
    const fresh = await resetPersonalWorkspace(db, target);
    const result = await resetPersonalWorkspace(db, { ...apply, expected: fresh.expected });
    expect(result.after).toMatchObject({ mailboxes: 0, messages: 0, sources: 0, activeTasks: 0 });
    expect(await db.$count(identities, eq(identities.id, otherMailbox.id))).toBe(1);
    expect(await db.select().from(schema.domains).where(eq(schema.domains.workspaceId, workspaceId))).toEqual([domain]);
    expect(await db.select().from(webhooks).where(eq(webhooks.workspaceId, workspaceId))).toMatchObject([{ identityId: null }]);
    expect(await db.select().from(browserJobs).where(eq(browserJobs.workspaceId, workspaceId)))
      .toMatchObject([{ status: "cancelled", email: "", target: "" }]);

    expect(await (await request("inbox-prefix")).json()).toMatchObject({ prefix });
    expect(await (await request("forwarding")).json()).toEqual({ destination: null, sources: [] });
    expect((await deliver()).status).toBe(404);
    expect((await request("identities", { name: "Fake", agent: "Fake", email: destination })).status).toBe(409);
    const batch = await request("inboxes/provision", {
      service: "store.test", addresses: [destination], idempotencyKey: crypto.randomUUID(),
    });
    expect(await batch.json()).toMatchObject({ results: [{ error: "Address already in use" }] });
    expect(await (await request("identities")).json()).toEqual([]);
    for (const r of await Promise.all([request("forwarding/enable", {}), request("forwarding/enable", {})]))
      expect(await r.json()).toEqual({ destination });
    expect(await (await request("identities")).json()).toMatchObject([{ email: destination, isForwarding: true }]);
    expect((await deliver()).status).toBe(201);
  } finally {
    try {
      const owner = inArray(workspaces.clerkUserId, [userId, other]);
      const ids = db.select({ id: workspaces.id }).from(workspaces).where(owner);
      await db.delete(schema.vaultEntries).where(inArray(schema.vaultEntries.workspaceId, ids));
      await db.delete(identities).where(inArray(identities.workspaceId, ids));
      await db.delete(schema.domains).where(inArray(schema.domains.workspaceId, ids));
      await db.delete(inboxPrefixes).where(inArray(inboxPrefixes.workspaceId, ids));
      await db.delete(workspaces).where(owner);
    } finally {
      await client.end();
    }
  }
}, 15000);

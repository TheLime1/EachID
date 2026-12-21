import { expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { createApp } from "./app";
import * as schema from "./schema";
import { websiteVoteRoutes } from "./verified-websites";

const url = process.env.TEST_DATABASE_URL;
test.skipIf(!url)("only proven signups publish badges and personal votes are unique, scoped and bounded", async () => {
  const client = postgres(url!, { max: 5 });
  const db = drizzle(client, { schema });
  const uuid = () => crypto.randomUUID();
  const prefix = "site" + uuid().slice(0, 8);
  const first = prefix + ".co.uk", second = prefix + ".com";
  const owner = uuid(), member = uuid();
  const { workspaces, identities, browserJobs, vaultEntries } = schema;
  const ids = [uuid(), uuid()];
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)) });
    await db.insert(workspaces).values([owner, member].map((clerkUserId, i) => ({ id: ids[i], clerkUserId })));
    const boxes = await db.insert(identities).values(ids.map((workspaceId, i) => ({
      workspaceId, email: prefix + "." + i + "@eachid.email", name: "Mailbox", agent: "Test",
    }))).returning();
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
    const app = createApp({
      db, ownerId: owner, kek: key, credentialKek: key, origins: ["https://eachid.dev"], ingestSecret: uuid(),
      authenticate: async req => {
        const userId = req.headers.get("Authorization")?.slice(7);
        return userId === owner || userId === member ? { userId } : null;
      },
    });
    function request(path: string, user?: string, body?: object) {
      return app.request("/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(user && { Authorization: "Bearer " + user }) },
        body: body && JSON.stringify(body),
      });
    }
    const vote = (domain: string, user = member) => request("website-votes", user, { domain });
    const directory = async (args = "") => (await request("verified-websites?q=" + prefix + args)).json();
    const board = async (user: string) => (await request("website-votes?q=" + prefix, user)).json();
    expect((await request("website-votes")).status).toBe(401);
    expect((await request("website-votes", undefined, { domain: first })).status).toBe(401);
    expect((await websiteVoteRoutes(db).request("/", {}, { mcp: true })).status).toBe(404);
    expect((await request("verified-websites", owner, { domain: first })).status).toBe(404);
    expect((await request("verified-websites?page=0")).status).toBe(400);
    expect((await request("website-votes?size=51", member)).status).toBe(400);
    expect((await request("website-votes", member, { domain: first, verifiedBy: "admin" })).status).toBe(400);
    for (const domain of ["", "invalid", "localhost", "10.0.0.1", "[::1]", "a.internal", "co.uk",
      "user.github.io", "a.onion", "a.example.com", "éxample.com", "host:444", "a..com", "https://example.com",
      "a.com/path", "a.com?x=1", "a@b.com", "-bad.com", "a".repeat(64) + ".com"]) {
      expect((await vote(domain)).status).toBe(400);
    }
    const concurrent = await Promise.all([first, "WWW." + first.toUpperCase(), " " + first + " "]
      .map(async domain => (await vote(domain)).json()));
    for (const row of concurrent) expect(row).toEqual({ domain: first, voted: true, votes: 1 });
    expect((await board(owner)).items).toEqual([{ domain: first, voted: false, votes: 1 }]);
    expect(await (await vote(first, owner)).json()).toEqual({ domain: first, voted: true, votes: 2 });
    expect((await directory()).items).toEqual([]);

    async function signup(domain: string, i: number, patch: Partial<typeof browserJobs.$inferInsert> = {}) {
      const box = boxes[i], vaultId = uuid();
      await db.insert(vaultEntries).values({
        id: vaultId, workspaceId: box.workspaceId, identityId: box.id, serviceKey: domain,
        label: domain, ciphertext: "private", wrapIv: "iv", wrappedKey: "private", dataIv: "iv",
      });
      await db.insert(browserJobs).values({
        workspaceId: box.workspaceId, identityId: box.id, requestKey: uuid(), email: box.email,
        target: "https://www." + domain + "/private", mode: "cloud", task: "signup",
        status: "success", phase: "complete", endedAt: new Date(), vaultId,
        meter: { websiteTaskVersion: 1, version: "test", calls: [], sessions: [] }, ...patch,
      });
    }
    await signup(first, 1);
    expect((await board(owner)).items).toEqual([]);
    expect((await vote(first)).status).toBe(409);
    expect((await directory()).items).toEqual([{ domain: first, verifiedBy: "community" }]);
    await signup(first, 0);
    await signup(second, 1);
    await signup(prefix + "-failure.com", 0, { status: "failed" });
    await signup(prefix + "-manual.com", 0, { vaultId: null });
    await signup(prefix + "-legacy.com", 0, { meter: { version: "test", calls: [], sessions: [] } });
    await signup(prefix + "-signin.com", 0, { task: "signin" });
    await signup(prefix + "-benchmark.com", 0, { task: "benchmark" });
    await signup(prefix + "-local.com", 0, { mode: "local" });
    await signup(prefix + "-wrong.com", 1, { target: "https://another.com/" });
    await signup(prefix + "-mixed.com", 1, { workspaceId: ids[0] });
    await signup(prefix + ".example.com", 1);
    await signup(prefix + ".github.io", 1);
    expect(await directory()).toEqual({ page: 1, size: 20, total: 2, items: [
      { domain: first, verifiedBy: "admin" }, { domain: second, verifiedBy: "community" },
    ] });
    expect(await directory("&page=2&size=1")).toEqual({
      page: 2, size: 1, total: 2, items: [{ domain: second, verifiedBy: "community" }],
    });
    const burst = await Promise.all(Array.from({ length: 21 }, (_, i) => vote(prefix + "-vote" + i + ".com")));
    expect(burst.filter(r => r.status === 200)).toHaveLength(19);
    expect(burst.filter(r => r.status === 429)).toHaveLength(2);
    const item = (await board(member)).items[0];
    expect(await (await vote(item.domain)).json()).toEqual(item);
    expect((await board(owner)).items[0].voted).toBe(false);
    expect((await directory()).total).toBe(2);
  } finally {
    await db.delete(browserJobs).where(inArray(browserJobs.workspaceId, ids));
    await db.delete(vaultEntries).where(inArray(vaultEntries.workspaceId, ids));
    await db.delete(identities).where(inArray(identities.workspaceId, ids));
    await db.delete(workspaces).where(inArray(workspaces.id, ids));
    await client.end();
  }
}, 20000);

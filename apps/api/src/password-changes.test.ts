import { describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { createApp } from "./app";
import { importVaultKey } from "./crypto";
import * as schema from "./schema";

const url = process.env.TEST_DATABASE_URL;
const { workspaces, identities, vaultEntries, passwordChanges, browserJobs } = schema;
describe.skipIf(!url)("Account Vault password lifecycle", () => {
  test("only the owner can replace one encrypted revision at a time", async () => {
    const pool = postgres(url!, { max: 3 });
    const db = drizzle(pool, { schema });
    const uuid = () => crypto.randomUUID();
    const owner = uuid(),
      other = uuid(),
      inbox = uuid(),
      secret = uuid();
    const email = owner + ".test@eachid.email";
    const service = "example.test";
    try {
      await migrate(db, {
        migrationsFolder: fileURLToPath(
          new URL("../migrations/", import.meta.url),
        ),
      });
      const [workspace] = await db
        .insert(workspaces)
        .values({ clerkUserId: owner })
        .returning();
      const workspaceId = workspace.id;
      await db
        .insert(identities)
        .values({
          id: inbox,
          workspaceId,
          name: "Private",
          agent: "Private",
          email,
        });
      const app = createApp({
        db,
        credentialKek: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]),
        ingestSecret: secret,
        origins: ["https://eachid.example"],
        kek: await importVaultKey(
          Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
            "base64",
          ),
        ),
        authenticate: async (req) => {
          const token = req.headers.get("Authorization");
          return {
            userId: token === "Bearer other" ? other : owner,
            recentlyVerified: token !== "Bearer stale",
          };
        },
        mcpAuth: {
          issuer: "https://clerk.example.test",
          resource: "https://api.eachid.dev/mcp",
          verify: async (token) => ({
            userId: owner,
            clientId: token,
            id: "grant",
            scopes: ["vault:save", "mail:read"],
          }),
        },
      });
      const rest = (
        path: string,
        method = "GET",
        data?: object,
        token = "owner",
      ) =>
        app.request(path, {
          method,
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: data && JSON.stringify(data),
        });
      const call = (name: string, args: object) =>
        rest(
          "/mcp",
          "POST",
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          },
          "client",
        );
      const base = "/v1/vault";
      expect((await rest(base + "/unlock", "POST", {})).status).toBe(404);
      const input = {
        identityId: inbox,
        service,
        username: "private-login",
        password: "test-secret-old",
      };
      for (const invalid of [
        { ...input, username: " " },
        { ...input, password: "" },
        { ...input, password: "a".repeat(8193) },
        { ...input, sealed: {} },
      ]) {
        expect((await rest(base, "POST", invalid)).status).toBe(400);
      }
      const saved = await (await rest(base, "POST", input, "stale")).json();
      expect(saved.revision).toBe(1);
      const vault = "/v1/vault/" + saved.id;
      expect((await rest(vault, "DELETE", undefined, "other")).status).toBe(404);
      const request = {
        identityId: inbox,
        service,
        reason: "recovery",
        idempotencyKey: uuid(),
      };
      for (const [name, args] of [
        ["request_password_change", request],
        ["update_password", { id: uuid(), password: "test-secret-next" }],
        ["get_password_change", { id: uuid() }],
        ["find_recovery_email", { id: uuid() }],
      ] as const) {
        const error = await (await call(name, args)).json();
        expect(error.error.code).toBe(-32602);
        expect(JSON.stringify(error)).not.toMatch(/test-secret|private-login/);
      }
      expect(await db.select().from(passwordChanges)
        .where(eq(passwordChanges.workspaceId, workspaceId))).toHaveLength(0);
      const read = async () => {
        const { username, password } = await (await rest(vault, "GET", undefined, "stale")).json();
        return { username, password };
      };
      const replace = (body: object, token = "owner") =>
        rest(vault + "/password", "PATCH", body, token);
      const first = { revision: 1, password: "test-secret-next", reason: "recovery" };
      expect((await replace({ ...first, password: "" })).status).toBe(400);
      expect((await replace({ ...first, sealed: {} })).status).toBe(400);
      expect((await replace(first, "other")).status).toBe(404);
      expect(await read()).toEqual({ username: input.username, password: input.password });
      const [job] = await db
        .insert(browserJobs)
        .values({
          workspaceId,
          identityId: inbox,
          requestKey: uuid(),
          vaultId: saved.id,
          email,
          target: "https://example.test/",
          task: "signin",
          mode: "cloud",
          status: "running",
          phase: "signin",
          meter: { version: "fixture", sessions: [], calls: [] },
        })
        .returning();
      expect((await replace(first)).status).toBe(409);
      await db
        .update(browserJobs)
        .set({ status: "queued" })
        .where(eq(browserJobs.id, job.id));
      const raced = await Promise.all([replace(first), replace(first)]);
      expect(raced.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (
          await db.select().from(browserJobs).where(eq(browserJobs.id, job.id))
        )[0].status,
      ).toBe("cancelled");
      expect(await read()).toEqual({ username: input.username, password: "test-secret-next" });
      const second = { revision: 2, password: "test-secret-direct", reason: "change" };
      expect(await (await replace(second, "stale")).json()).toEqual({
        id: saved.id,
        identityId: inbox,
        revision: 3,
      });
      expect((await replace(second)).status).toBe(409);
      expect(await read()).toEqual({ username: input.username, password: "test-secret-direct" });
      expect(
        JSON.stringify(await (await rest("/v1/history")).json()),
      ).not.toContain("test-secret");
      expect(
        JSON.stringify(
          await db
            .select()
            .from(vaultEntries)
            .where(eq(vaultEntries.id, saved.id)),
        ),
      ).not.toContain("test-secret");
    } finally {
      const ids = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(inArray(workspaces.clerkUserId, [owner, other]));
      await db
        .delete(vaultEntries)
        .where(inArray(vaultEntries.workspaceId, ids));
      await db.delete(identities).where(inArray(identities.workspaceId, ids));
      await db
        .delete(workspaces)
        .where(inArray(workspaces.clerkUserId, [owner, other]));
      await pool.end();
    }
  }, 15000);
});

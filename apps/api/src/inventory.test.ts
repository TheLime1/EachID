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
const { workspaces, identities, vaultEntries } = schema;
describe.skipIf(!url)("Account inventory", () => {
  test("isolates metadata, promotes pending signups and keeps account records independent of Vault", async () => {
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
      await db.insert(identities).values({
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
            scopes:
              token === "limited" ? ["mail:read"] : ["vault:save", "mail:read"],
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
      const call = (name: string, args: object, token = "client") =>
        rest(
          "/mcp",
          "POST",
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          },
          token,
        );
      const tool = async (
        name: string,
        args: object,
        client = "client",
        fails = false,
      ) => {
        const response = await call(name, args, client);
        expect(response.status).toBe(200);
        const result = (await response.json()).result;
        expect(!!result.isError).toBe(fails);
        const output = result.content[0].text;
        expect(output).not.toMatch(
          /test-secret|private-login|reset-token|987654/,
        );
        return fails ? output : JSON.parse(output);
      };
      const path = "/v1/inventory";
      const account = { identityId: inbox, service };
      const input = { ...account, method: "passwordless", status: "pending" };
      expect((await rest(path, "POST", input, "other")).status).toBe(404);
      expect(
        (await rest(path, "POST", { ...input, password: "test-secret" }))
          .status,
      ).toBe(400);
      expect(
        (await rest(path, "POST", { ...input, status: "invalid" })).status,
      ).toBe(400);
      expect(
        (await call("get_account_status", account, "limited")).status,
      ).toBe(403);
      expect((await call("record_account", input, "limited")).status).toBe(403);
      expect(await tool("get_account_status", account)).toEqual({
        tracked: false,
      });
      expect(await tool("record_account", input)).toEqual({
        tracked: true,
        method: "passwordless",
        status: "pending",
        hasPassword: false,
      });
      expect(
        (
          await rest(path, "POST", {
            ...input,
            service: "https://www.example.test/login?q=secret",
          })
        ).status,
      ).toBe(409);
      const [pending] = (
        await (
          await rest(
            path +
              "?status=pending&inbox=" +
              inbox +
              "&method=passwordless&q=Example",
          )
        ).json()
      ).items;
      expect(pending).toMatchObject({
        ...input,
        hasPassword: false,
        email,
        name: "Private",
      });
      const item = path + "/" + pending.id;
      const update = { method: "sso", status: "suspended" };
      expect((await rest(item, "PATCH", update, "other")).status).toBe(404);
      expect((await rest(item, "DELETE", undefined, "other")).status).toBe(404);
      const [job] = await db.insert(schema.browserJobs).values({
        workspaceId, identityId: inbox, email, requestKey: uuid(),
        mode: "cloud", task: "signup", phase: "verify", target: "https://" + service + "/signup",
        status: "running", meter: { version: "test", calls: [], sessions: [] },
      }).returning();
      expect((await rest(item + "?status=pending", "DELETE")).status).toBe(409);
      expect((await rest(item, "DELETE")).status).toBe(409);
      await db.update(schema.browserJobs).set({ status: "failed" }).where(eq(schema.browserJobs.id, job.id));
      expect(
        (await (await rest(path, "GET", undefined, "other")).json()).total,
      ).toBe(0);
      const save = async (service: string) =>
        (
          await rest("/v1/vault", "POST", {
            ...account,
            service,
            password: "test-secret",
            username: "private-login",
          })
        ).json();
      const saved = await save(service);
      expect(saved.id).toBeTruthy();
      const list = "list_vault_accounts";
      expect((await call(list, { service }, "limited")).status).toBe(403);
      const refs = {
        total: 1,
        items: [
          {
            accountId: pending.id,
            credentialId: saved.id,
            identityId: inbox,
            method: "password",
            status: "active",
            service,
          },
        ],
      };
      expect(await tool(list, { service })).toEqual(refs);
      expect(await tool(list, { inbox })).toEqual(refs);
      expect(await tool(list, { service: "unrelated.test", inbox })).toEqual({
        items: [],
        total: 0,
      });
      expect(await tool("get_account_status", account)).toEqual({
        tracked: true,
        method: "password",
        status: "active",
        hasPassword: true,
      });
      expect((await rest(item, "DELETE")).status).toBe(409);
      expect(await (await rest(item, "PATCH", update)).json()).toMatchObject({
        ...update,
        hasPassword: true,
      });
      expect((await rest("/v1/vault/" + saved.id, "DELETE")).ok).toBe(true);
      expect(await tool("get_account_status", account)).toEqual({
        tracked: true,
        ...update,
        hasPassword: false,
      });
      expect((await tool(list, { service })).items[0].credentialId).toBeNull();
      await save("new.test");
      expect((await rest(item + "?status=pending", "DELETE")).status).toBe(409);
      expect((await rest(item, "DELETE")).status).toBe(200);
      const retry = await (await rest(path, "POST", input)).json();
      expect((await rest(path + "/" + retry.id + "?status=pending", "DELETE")).status).toBe(200);
      const final = await (await rest(path + "?page=1&size=10")).json();
      expect(final.total).toBe(1);
      expect(final.items[0]).toMatchObject({
        status: "active",
        method: "password",
        service: "new.test",
        hasPassword: true,
      });
      expect(JSON.stringify(final)).not.toMatch(
        /private-login|test-secret|ciphertext|wrappedKey/,
      );
      const result = await rest(path, "POST", {
        ...input,
        method: "sso",
        status: "active",
      });
      expect(result.status).toBe(201);
      expect(await result.json()).toMatchObject({
        service,
        email,
        method: "sso",
        status: "active",
        hasPassword: false,
      });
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

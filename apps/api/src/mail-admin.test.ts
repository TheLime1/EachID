import { describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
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
describe.skipIf(!url)("Dashboard controls", () => {
  test("isolates mail waits, read state, private reports and credit-only usage", async () => {
    const pool = postgres(url!, { max: 3 });
    const db = drizzle(pool, { schema });
    const uuid = () => crypto.randomUUID();
    const owner = uuid(),
      other = uuid(),
      inbox = uuid(),
      dashboardSecret = uuid(),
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
        dashboardSecret,
        ingestSecret: secret,
        ownerId: owner,
        cloudUsers: [owner, other],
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
              token === "limited"
                ? ["inboxes:read"]
                : ["vault:save", "mail:read"],
          }),
        },
      });
      const rest = (
        path: string,
        method = "GET",
        data?: object,
        token = "owner",
        dashboard = false,
      ) =>
        app.request(path, {
          method,
          headers: {
            ...(dashboard ? { "X-EachID-Dashboard": dashboardSecret } : {}),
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
      const api = (path: string, token = "owner") =>
        rest("/v1/" + path, "GET", undefined, token);
      expect((await (await api("inbox-prefix")).json()).owner).toBe(true);
      expect(
        (await (await api("inbox-prefix", "other")).json()).owner,
      ).toBeUndefined();
      expect((await api("admin/report", "other")).status).toBe(404);
      expect((await api("admin/report?view=money", "other")).status).toBe(404);
      expect((await api("admin/report?month=bad")).status).toBe(400);
      const send = async (sender: string, letter: string) => {
        const res = await rest(
          "/internal/email",
          "POST",
          {
            recipient: email,
            sender,
            deliveryId: letter.repeat(64),
            subject: "do not leak",
            text: "test-secret",
            receivedAt: new Date().toISOString(),
            truncated: false,
          },
          secret,
        );
        expect(res.status).toBe(201);
      };
      await send("info@demo.test", "a");
      const args = { inbox, sender: "demo.test", timeoutSeconds: 4 };
      expect((await call("wait_for_email", args, "limited")).status).toBe(403);
      expect(
        (await rest("/v1/messages/wait", "POST", args, "other")).status,
      ).toBe(404);
      const waiting = tool("wait_for_email", args);
      await Bun.sleep(100);
      await send("info@other.test", "b");
      await send("new@demo.test", "c");
      const result = await waiting;
      expect(result).toMatchObject({
        timedOut: false,
        message: { sender: "new@demo.test" },
      });
      expect(Object.keys(result.message).sort()).toEqual([
        "id",
        "receivedAt",
        "sender",
      ]);
      expect(
        await tool("wait_for_email", { ...args, timeoutSeconds: 1 }),
      ).toEqual({ timedOut: true, message: null });
      expect(
        (await rest("/v1/messages/read-all", "POST", { inbox }, "other"))
          .status,
      ).toBe(404);
      expect(
        await (await rest("/v1/messages/read-all", "POST", { inbox })).json(),
      ).toEqual({ updated: 3 });
      expect(
        await (await rest("/v1/messages/read-all", "POST", {})).json(),
      ).toEqual({ updated: 0 });
      const meter = {
        version: "test",
        calls: [
          {
            usd: 0.003,
            phase: "signin" as const,
            input: 10,
            output: 5,
            cached: 0,
            writes: 0,
            reasoning: 0,
          },
        ],
        sessions: [
          {
            browser: 0.012,
            proxy: 0.004,
            mb: 1,
            phase: "signin" as const,
            pending: false,
          },
        ],
      };
      const now = new Date();
      await db.insert(schema.browserJobs).values({
        workspaceId,
        identityId: inbox,
        email,
        mode: "cloud",
        task: "signin",
        target: "https://example.test/",
        requestKey: uuid(),
        phase: "complete",
        status: "success",
        startedAt: now,
        endedAt: now,
        meter,
      });
      for (const path of ["browser/usage", "browser", "browser/cloud"]) {
        const body = await (await api(path)).json();
        expect(JSON.stringify(body)).not.toMatch(
          /"meter"|"model"|"proxy"|"browser"|"usd"/,
        );
        if (path === "browser/usage") {
          expect(body.daily).toEqual([
            { date: now.toISOString().slice(0, 10), credits: 2 },
          ]);
          expect(body.creditsUsed).toBe(2);
        }
      }
      expect((await api("browser/usage?month=2020-14")).status).toBe(400);
      const accounts = await (await api("admin/report")).json();
      expect(
        accounts.items.find((row: any) => row.user === owner),
      ).toMatchObject({
        owner: true,
        model: 0.003,
        browser: 0.012,
        proxy: 0.004,
        tasks: 1,
      });
      const money = await (await api("admin/report?view=money")).json();
      expect(money.browser).toBeGreaterThanOrEqual(0.012);
      expect(money.paying).toBeNull();
      const keys = "/workspace/keys";
      const manage = (method: string, data?: object, token?: string, suffix = "") =>
        rest(keys + suffix, method, data, token, true);
      const options = { name: "QA", days: 7, save: true, reveal: true };
      const wrongProof = await app.request(keys, {
        headers: { Authorization: "Bearer owner", "X-EachID-Dashboard": secret },
      });
      expect(wrongProof.status).toBe(404);
      for (const path of ["/v1/vault-keys", keys]) {
        expect((await rest(path)).status).toBe(404);
        expect((await rest(path, "POST", options)).status).toBe(404);
        expect((await rest(path + "/" + uuid(), "DELETE")).status).toBe(404);
      }
      expect((await manage("POST", options, "stale")).status).toBe(403);
      const limited = await (
        await manage("POST", { name: "list", days: 1 })
      ).json();
      const issued = await (await manage("POST", options)).json();
      expect(issued.token).toMatch(/^eid_vlt_/);
      expect((await manage("GET", undefined, issued.token)).status).toBe(401);
      const listing = await (await manage("GET")).text();
      expect(listing).toContain(issued.id);
      expect(listing).not.toContain(issued.token);
      expect(listing).not.toContain("digest");
      expect((await api("vault", limited.token)).status).toBe(200);
      expect((await rest("/v1/vault", "POST", {}, limited.token)).status).toBe(
        403,
      );
      for (const path of [
        "messages",
        "history",
        "browser/usage",
        "admin/report",
        "webhooks",
        "vault-keys",
        "inventory",
      ]) {
        expect((await api(path, issued.token)).status).toBe(403);
      }
      expect(
        (await rest("/v1/vault/export", "POST", {}, issued.token)).status,
      ).toBe(403);
      const login = { identityId: inbox, service, username: email, password: "fixture-test-password" };
      const saved = await rest(
        "/v1/vault",
        "POST",
        login,
        issued.token,
      );
      expect(saved.status).toBe(201);
      const entry = await saved.json();
      expect((await api("vault/" + entry.id, limited.token)).status).toBe(403);
      const detail = await api("vault/" + entry.id, issued.token);
      expect(detail.status).toBe(200);
      expect(await detail.json()).toMatchObject({ username: email, password: login.password });
      expect(
        (await rest("/v1/vault/" + entry.id, "DELETE", undefined, issued.token))
          .status,
      ).toBe(403);
      const batch = await rest(
        "/v1/vault/reveal",
        "POST",
        { service, confirmPlaintext: true },
        issued.token,
      );
      expect(batch.status).toBe(200);
      const payload = await batch.json();
      expect(payload.items).toMatchObject([{ id: entry.id, username: email, password: login.password }]);
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const exchange = (code: string, proof = verifier) =>
        app.request("/local-vault/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, verifier: proof }),
        });
      expect((await manage("POST", { challenge }, "stale")).status).toBe(403);
      expect((await manage("POST", { challenge, save: true })).status).toBe(400);
      const approval = await (await manage("POST", { challenge })).json();
      expect(Object.keys(approval)).toEqual(["code"]);
      const pending = (await (await manage("GET")).json()).find((row: { localBot: boolean }) => row.localBot);
      expect(pending).toMatchObject({ reveal: false, save: false });
      expect((await exchange(approval.code, randomBytes(32).toString("base64url"))).status).toBe(400);
      const exchanges = await Promise.all([exchange(approval.code), exchange(approval.code)]);
      expect(exchanges.map(response => response.status).sort()).toEqual([200, 400]);
      const approved = exchanges.find(response => response.ok)!;
      expect(approved.headers.get("Cache-Control")).toContain("no-store");
      const bot = { ...await approved.json(), id: pending.id };
      expect(bot.token).toMatch(/^eid_vlt_/);
      expect((await rest("/v1/vault", "POST", login, bot.token)).status).toBe(403);
      expect((await rest("/v1/vault/export", "POST", {}, bot.token)).status).toBe(403);
      const expired = await (await manage("POST", { challenge })).json();
      const pendingGrant = (await (await manage("GET")).json()).find(
        (row: { localBot: boolean; reveal: boolean }) => row.localBot && !row.reveal,
      );
      await db.update(schema.vaultKeys).set({ expiresAt: new Date(0) }).where(eq(schema.vaultKeys.id, pendingGrant.id));
      expect((await exchange(expired.code)).status).toBe(400);
      const lookup = (body: object) => rest("/v1/vault/reveal", "POST", { confirmPlaintext: true, ...body }, bot.token);
      expect((await api("vault", bot.token)).status).toBe(403);
      expect((await api("vault?service=" + service, bot.token)).status).toBe(200);
      expect((await api("vault/" + entry.id, bot.token)).status).toBe(403);
      expect((await lookup({ service })).status).toBe(403);
      expect((await lookup({ credentialIds: [entry.id] })).status).toBe(403);
      expect((await lookup({ service, credentialIds: [entry.id, uuid()] })).status).toBe(403);
      expect((await lookup({ service: "other.example", credentialIds: [entry.id] })).status).toBe(404);
      const one = await lookup({ service, credentialIds: [entry.id] });
      expect(await one.json()).toMatchObject({ items: [{ id: entry.id, username: email, password: login.password }] });
      expect((await manage("DELETE", undefined, "owner", "/" + bot.id)).status).toBe(204);
      expect((await lookup({ service, credentialIds: [entry.id] })).status).toBe(401);
      const audit = await (await api("history?q=vault-key")).text();
      expect(audit).toContain("vault-key:" + issued.id);
      expect(audit).not.toContain(issued.token);
      expect(audit).not.toContain(bot.token);
      expect(audit).not.toContain(login.password);
      expect(audit).not.toContain(approval.code);
      expect(
        (await manage("DELETE", undefined, "other", "/" + issued.id))
          .status,
      ).toBe(404);
      expect((await manage("DELETE", undefined, "owner", "/" + issued.id)).status).toBe(204);
      const keyHistory = await (await api("history?q=vault_key")).text();
      expect(keyHistory).toContain("create_vault_key");
      expect(keyHistory).toContain("revoke_vault_key");
      expect(keyHistory).not.toContain(issued.token);
      expect((await api("vault", issued.token)).status).toBe(401);
      await db
        .update(schema.vaultKeys)
        .set({ expiresAt: new Date(0) })
        .where(eq(schema.vaultKeys.id, limited.id));
      expect((await api("vault", limited.token)).status).toBe(401);
    } finally {
      const ids = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(inArray(workspaces.clerkUserId, [owner, other]));
      await db
        .delete(schema.browserJobs)
        .where(inArray(schema.browserJobs.workspaceId, ids));
      await db
        .delete(vaultEntries)
        .where(inArray(vaultEntries.workspaceId, ids));
      await db
        .delete(schema.inventory)
        .where(inArray(schema.inventory.workspaceId, ids));
      await db.delete(identities).where(inArray(identities.workspaceId, ids));
      await db
        .delete(workspaces)
        .where(inArray(workspaces.clerkUserId, [owner, other]));
      await pool.end();
    }
  }, 15000);
});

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
const { workspaces, identities, vaultEntries, passwordChanges, browserJobs } =
  schema;
describe.skipIf(!url)("Owner-approved password lifecycle", () => {
  test("one write per revision, client isolation and private reset delivery hints", async () => {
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
            orgId: null,
            orgRole: null,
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
                ? ["vault:save"]
                : ["vault:save", "mail:read"],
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
      const input = {
        identityId: inbox,
        service,
        username: "private-login",
        password: "test-secret-old",
      };
      const saved = await (await rest("/v1/vault", "POST", input)).json();
      expect(saved.revision).toBe(1);
      const vault = "/v1/vault/" + saved.id;
      const request = {
        identityId: inbox,
        service,
        reason: "recovery",
        idempotencyKey: uuid(),
      };
      const proposal = await tool("request_password_change", request);
      expect(proposal).toMatchObject({
        status: "pending",
        service,
        identityId: inbox,
      });
      expect(proposal.clientId).toBeUndefined();
      expect(proposal.mailbox).toBeUndefined();
      expect(await tool("request_password_change", request)).toEqual(proposal);
      await tool(
        "request_password_change",
        { ...request, reason: "change" },
        "client",
        true,
      );
      const id = proposal.id;
      const path = "/v1/password-changes/" + id;
      const approve = { approve: true };
      const entry = { id, password: "test-secret-next" };
      expect((await rest(path, "GET", undefined, "other")).status).toBe(404);
      expect(
        (await rest(path + "/review", "POST", approve, "stale")).status,
      ).toBe(403);
      expect(
        (await rest(path, "PATCH", { password: entry.password })).status,
      ).toBe(404);
      await tool("update_password", entry, "client", true);
      await tool("find_recovery_email", { id }, "client", true);
      const review = await (
        await rest(path + "/review", "POST", approve)
      ).json();
      expect(review).toMatchObject({
        clientId: "client",
        mailbox: email,
        status: "approved",
      });
      expect((await rest(path + "/review", "POST", approve)).status).toBe(409);
      await tool("get_password_change", { id }, "different", true);
      await tool("update_password", entry, "different", true);
      expect(
        (await call("find_recovery_email", { id }, "limited")).status,
      ).toBe(403);
      const deliver = (key: string, sender: string, date: Date) =>
        rest(
          "/internal/email",
          "POST",
          {
            recipient: email,
            deliveryId: key.repeat(64),
            subject: "Reset password 987654",
            receivedAt: date.toISOString(),
            text: "reset-token",
            sender,
            truncated: false,
          },
          secret,
        );
      await deliver("a", "sender@example.test", new Date(Date.now() - 60_000));
      await deliver("b", "sender@example.test.invalid", new Date());
      expect((await tool("find_recovery_email", { id })).status).toBe(
        "waiting",
      );
      expect(
        (await deliver("c", "sender@mail.example.test", new Date())).status,
      ).toBe(201);
      expect(await tool("find_recovery_email", { id })).toEqual({
        status: "candidate",
        inboxUrl: proposal.inboxUrl,
      });
      await deliver("d", "sender@example.test", new Date());
      expect((await tool("find_recovery_email", { id })).status).toBe(
        "ambiguous",
      );
      expect(
        (await (await rest("/v1/messages?page=1&unread=true")).json()).total,
      ).toBe(4);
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
      await tool("update_password", entry, "client", true);
      await db
        .update(browserJobs)
        .set({ status: "queued" })
        .where(eq(browserJobs.id, job.id));
      const raced = await Promise.all([
        call("update_password", entry),
        call("update_password", entry),
      ]);
      const outcomes = await Promise.all(
        raced.map(async (res) => !!(await res.json()).result.isError),
      );
      expect(outcomes.sort()).toEqual([false, true]);
      expect((await tool("get_password_change", { id })).status).toBe(
        "completed",
      );
      expect(
        (
          await db.select().from(browserJobs).where(eq(browserJobs.id, job.id))
        )[0].status,
      ).toBe("cancelled");
      expect(await (await rest(vault)).json()).toMatchObject({
        username: input.username,
        password: entry.password,
      });
      await tool("update_password", entry, "client", true);
      const propose = () =>
        tool("request_password_change", {
          ...request,
          reason: "change",
          idempotencyKey: uuid(),
        });
      const next = await propose();
      const approveNext = "/v1/password-changes/" + next.id + "/review";
      expect((await rest(approveNext, "POST", approve)).status).toBe(200);
      expect((await rest(approveNext, "POST", { approve: false })).status).toBe(
        200,
      );
      await tool("update_password", { ...entry, id: next.id }, "client", true);
      const expired = await propose();
      await db
        .update(passwordChanges)
        .set({ expiresAt: new Date(0) })
        .where(eq(passwordChanges.id, expired.id));
      expect(
        (await tool("get_password_change", { id: expired.id })).status,
      ).toBe("expired");
      const old = await propose();
      await rest("/v1/password-changes/" + old.id + "/review", "POST", approve);
      const body = {
        revision: 2,
        reason: "change",
        password: "test-secret-direct",
      };
      const replace = (token: string) =>
        rest(vault + "/password", "PATCH", body, token);
      expect((await replace("stale")).status).toBe(403);
      expect((await replace("other")).status).toBe(404);
      expect(await (await replace("owner")).json()).toEqual({
        id: saved.id,
        identityId: inbox,
        revision: 3,
      });
      expect((await replace("owner")).status).toBe(409);
      expect((await tool("get_password_change", { id: old.id })).status).toBe(
        "superseded",
      );
      await tool("update_password", { ...entry, id: old.id }, "client", true);
      expect(await (await rest(vault)).json()).toMatchObject({
        username: input.username,
        password: body.password,
      });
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

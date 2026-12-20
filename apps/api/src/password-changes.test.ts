import { describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { createApp } from "./app";
import { importVaultKey } from "./crypto";
import { sealedLogin, unlockTestVault } from "./vault-test-helpers";
import {
  encryptedReplacement,
  generateVaultSecret,
  importVaultSecret,
  openCredential,
} from "../../../packages/sdk/vault";
import * as schema from "./schema";

const url = process.env.TEST_DATABASE_URL;
const { workspaces, identities, vaultEntries, passwordChanges, browserJobs } = schema;
describe.skipIf(!url)("Client-encrypted password lifecycle", () => {
  test("only a verified owner can pin a key and replace one encrypted revision at a time", async () => {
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
      const config = async () => (await rest(base + "/config")).json();
      expect(await config()).toEqual({ workspaceId, keyId: null });
      const secretKey = generateVaultSecret();
      const { keyId } = await importVaultSecret(secretKey);
      const unlock = (keyId: string, token = "owner") =>
        rest(base + "/unlock", "POST", { keyId }, token);
      expect((await unlock(keyId, "stale")).status).toBe(403);
      expect((await config()).keyId).toBeNull();
      const local = await unlockTestVault(rest, secretKey);
      expect((await unlock(keyId)).ok).toBe(true);
      const wrong = await importVaultSecret(generateVaultSecret());
      expect((await unlock(wrong.keyId)).status).toBe(409);
      expect(await config()).toEqual({ workspaceId, keyId });
      const input = {
        identityId: inbox,
        service,
        username: "private-login",
        password: "test-secret-old",
      };
      expect((await rest(base, "POST", input)).status).toBe(400);
      const sealed = await sealedLogin(local, input);
      for (const invalid of [
        { ...sealed, username: input.username },
        { ...sealed, password: input.password },
        { ...sealed, sealed: { ...sealed.sealed, version: 1 } },
        { ...sealed, sealed: { ...sealed.sealed, iv: "" } },
        { ...sealed, sealed: { ...sealed.sealed, ciphertext: "" } },
      ]) {
        expect((await rest(base, "POST", invalid)).status).toBe(400);
      }
      const foreign = await sealedLogin({ ...wrong, workspaceId }, input);
      expect((await rest(base, "POST", foreign)).status).toBe(409);
      const saved = await (await rest(base, "POST", sealed)).json();
      expect(saved.revision).toBe(1);
      const vault = "/v1/vault/" + saved.id;
      expect((await rest(vault, "DELETE", undefined, "stale")).status).toBe(403);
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
      const fetchEncrypted = async () => {
        const encrypted = await (await rest(vault)).json();
        expect(JSON.stringify(encrypted)).not.toMatch(/test-secret|private-login/);
        return encrypted;
      };
      const read = async () => openCredential(local, await fetchEncrypted());
      const replacement = async (
        revision: number, password: string, reason: "recovery" | "change",
      ) => encryptedReplacement(local, await fetchEncrypted(), { revision, password, reason });
      const replace = (body: object, token = "owner") =>
        rest(vault + "/password", "PATCH", body, token);
      const first = await replacement(1, "test-secret-next", "recovery");
      expect((await replace({ ...first, password: input.password })).status).toBe(400);
      expect((await replace(first, "stale")).status).toBe(403);
      expect((await replace(first, "other")).status).toBe(404);
      expect((await replace({ ...first, sealed: foreign.sealed })).status).toBe(409);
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
      const second = await replacement(2, "test-secret-direct", "change");
      expect(await (await replace(second)).json()).toEqual({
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

import { describe, expect, test } from "bun:test";
import { createApp } from "./app";
import { decryptValue, encryptValue, importVaultKey } from "./crypto";
import type { Database } from "./types";

const randomKey = () => importVaultKey(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"));
const unusedDb = new Proxy({} as Database, { get: () => { throw new Error("Unexpected database access"); } });
const org = crypto.randomUUID();
const id = crypto.randomUUID();

describe("server-managed envelopes", () => {
  test("round-trips Unicode and uses a different data key for each envelope", async () => {
    const kek = await randomKey();
    const text = "Internal ✓";
    const first = await encryptValue(kek, org, id, text, "webhook");
    const second = await encryptValue(kek, org, id, text, "webhook");
    expect(first.wrappedKey).not.toBe(second.wrappedKey);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(await decryptValue(kek, { ...first, workspaceId: org, id }, "webhook")).toBe(text);
  });

  test("rejects altered ciphertext, swapped tenants, record types and wrapping keys", async () => {
    const kek = await randomKey();
    const row = { ...await encryptValue(kek, org, id, "secret", "webhook"), workspaceId: org, id };
    const tampered = Buffer.from(row.ciphertext, "base64");
    tampered[0] ^= 1;
    await expect(decryptValue(kek, { ...row, ciphertext: tampered.toString("base64") }, "webhook")).rejects.toThrow();
    await expect(decryptValue(kek, { ...row, workspaceId: crypto.randomUUID() }, "webhook")).rejects.toThrow();
    await expect(decryptValue(kek, row, "message")).rejects.toThrow();
    await expect(decryptValue(await randomKey(), row, "webhook")).rejects.toThrow();
  });
});

test("rejects unauthenticated clients, missing organizations, and non-admin writes before database use", async () => {
  const app = createApp({ db: unusedDb, origins: ["https://eachid.example"], kek: await randomKey(),
    ingestSecret: crypto.randomUUID(), authenticate: async (request) => {
      const bearer = request.headers.get("Authorization");
      if (bearer === "Bearer no-org") return { userId: "u1", orgId: null, orgRole: null };
      if (bearer === "Bearer member") return { userId: "u2", orgId: org, orgRole: "org:member" };
      return null;
    },
  });
  expect((await app.request("/v1/identities")).status).toBe(401);
  expect((await app.request("/v1/identities", { headers: { Authorization: "Bearer no-org", "X-EachID-Workspace": "organization" } })).status).toBe(403);
  expect((await app.request("/v1/identities", { method: "POST", headers: { Authorization: "Bearer member", "X-EachID-Workspace": "organization" } })).status).toBe(403);
  expect((await app.request("/internal/email", { method: "POST" })).status).toBe(401);
  const options = { method: "OPTIONS", headers: { Origin: "https://eachid.example", "Access-Control-Request-Method": "GET" } };
  expect((await app.request("/v1/messages", options)).headers.get("Access-Control-Allow-Origin")).toBe("https://eachid.example");
  options.headers.Origin = "https://other.example";
  expect((await app.request("/v1/messages", options)).headers.get("Access-Control-Allow-Origin")).toBeNull();
});

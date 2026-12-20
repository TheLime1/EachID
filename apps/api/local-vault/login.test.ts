import { expect, test } from "bun:test";
import { generateVaultSecret, importVaultSecret, sealCredential } from "../../../packages/sdk";
import { readLogin, withVault } from "./login";

test("local pairing checks scopes, decrypts one matching login and never sends plaintext", async () => {
  const secret = generateVaultSecret();
  const token = "eid_vlt_" + "a".repeat(43);
  const vault = { ...await importVaultSecret(secret), workspaceId: crypto.randomUUID() };
  const service = "example.org";
  const row = { id: crypto.randomUUID(), identityId: crypto.randomUUID(), label: service, revision: 1 };
  const login = { username: "fixture-user", password: "fixture-password" };
  const entry = { ...row, sealed: await sealCredential(vault, row, login) };
  const other = { ...row, label: "other.example" };
  const swapped = { ...other, sealed: await sealCredential(vault, other, login) };
  let permissions = { reveal: true, save: false };
  let revoked = false;
  let response = entry;
  let listing = [row];
  const requests: string[] = [];
  const reads: unknown[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const body = await req.text();
      requests.push(req.url + JSON.stringify(Object.fromEntries(req.headers)) + body);
      if (revoked || req.headers.get("Authorization") !== "Bearer " + token)
        return new Response(null, { status: 401 });
      const url = new URL(req.url);
      if (url.pathname === "/v1/vault/config")
        return Response.json({ permissions, keyId: vault.keyId, workspaceId: vault.workspaceId });
      if (url.pathname === "/v1/vault")
        return Response.json({ items: listing, total: listing.length });
      if (url.pathname === "/v1/vault/reveal") {
        reads.push(JSON.parse(body));
        return Response.json({ items: [response], nextCursor: null });
      }
      return new Response(null, { status: 404 });
    },
  });
  const run = (name = service) => withVault({ secret, token },
    api => readLogin(api, { service: name }), server.url.origin);
  try {
    expect(await run()).toEqual({ service, ...login });
    expect(reads).toEqual([{ service, credentialIds: [row.id], confirmPlaintext: true }]);
    expect(await run("other.example")).toHaveProperty("status");
    listing = [row, { ...row, id: crypto.randomUUID() }];
    expect(await run()).toHaveProperty("choices");
    expect(reads).toHaveLength(1);
    listing = [row];
    response = swapped;
    await expect(run()).rejects.toThrow("Login mismatch");
    permissions = { reveal: true, save: true };
    await expect(run()).rejects.toThrow("read-only");
    permissions = { reveal: false, save: false };
    await expect(run()).rejects.toThrow("read-only");
    revoked = true;
    await expect(run()).rejects.toThrow();
    expect(reads).toHaveLength(2);
    for (const value of [login.username, login.password, secret])
      expect(requests.join(" ")).not.toContain(value);
  } finally {
    server.stop(true);
  }
});

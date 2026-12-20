import { expect, test } from "bun:test";
import {
  EachID,
  generateVaultSecret,
  importVaultSecret,
  openCredential,
  sealCredential,
  type EncryptedEntry,
} from "./index";

test("Vault authentication covers workspace, ID, identity, service, revision and content", async () => {
  const vault = {
    ...(await importVaultSecret(generateVaultSecret())),
    workspaceId: crypto.randomUUID(),
  };
  const login = { username: "fixture-α", password: "  fixture 😄\n" };
  const binding = {
    id: crypto.randomUUID(),
    identityId: crypto.randomUUID(),
    label: "vault.test",
    revision: 3,
  };
  const sealed = await sealCredential(vault, binding, login);
  const row = { ...binding, sealed };
  expect(vault.key.extractable).toBe(false);
  expect((await sealCredential(vault, binding, login)).iv).not.toBe(sealed.iv);
  expect(await openCredential(vault, row)).toEqual(login);
  for (const modified of [
    { id: crypto.randomUUID() },
    { identityId: crypto.randomUUID() },
    { revision: 4 },
    { label: "another.test" },
    { identityId: null },
    { sealed: { ...sealed, iv: btoa("test-fixture") } },
    { sealed: { ...sealed, ciphertext: btoa("corrupt") } },
  ]) {
    await expect(
      openCredential(vault, { ...row, ...modified }),
    ).rejects.toThrow();
  }
  await expect(
    openCredential({ ...vault, workspaceId: crypto.randomUUID() }, row),
  ).rejects.toThrow();
  await expect(
    importVaultSecret("eid_vlt_" + "a".repeat(43)),
  ).rejects.toThrow();
});

test("SDK keeps local credentials and keys off the wire through save, read, bulk reveal and update", async () => {
  const secret = generateVaultSecret();
  const { keyId } = await importVaultSecret(secret);
  const workspaceId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const login = {
    username: "fixture-private",
    password: "fixture-initial-secret",
  };
  const password = "fixture-replacement-secret";
  const requests: string[] = [];
  let entry: EncryptedEntry;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = await req.text();
      requests.push(
        [req.url, JSON.stringify(Object.fromEntries(req.headers)), body].join(
          "\n",
        ),
      );
      const path = new URL(req.url).pathname;
      if (path.endsWith("/config"))
        return Response.json({ keyId, workspaceId });
      if (path.endsWith("/vault")) {
        const { id, identityId, service, sealed } = JSON.parse(body);
        entry = { id, identityId, revision: 1, label: service, sealed };
        return Response.json({ id });
      }
      if (path.endsWith("/password")) {
        entry = { ...entry, revision: 2, sealed: JSON.parse(body).sealed };
        return Response.json({ id: entry.id, revision: 2 });
      }
      if (path.endsWith("/reveal"))
        return Response.json({
          items: [{ ...entry, accountId, email: "public@test.invalid" }],
          nextCursor: null,
        });
      return Response.json(entry);
    },
  });
  try {
    const api = new EachID("test-token", server.url.origin);
    await expect(
      new EachID(secret, server.url.origin).listVault(),
    ).rejects.toThrow();
    expect(requests).toHaveLength(0);
    await api.unlockVault(secret);
    const { id } = await api.saveAccount({
      service: "https://www.example.test/user",
      identityId: crypto.randomUUID(),
      ...login,
    });
    expect(await api.revealAccount(id)).toEqual(login);
    expect(
      (
        await api.revealAccounts({
          accountIds: [accountId],
          confirmPlaintext: true,
        })
      ).items[0],
    ).toMatchObject(login);
    await api.updatePassword(id, { revision: 1, reason: "change", password });
    api.lockVault();
    await expect(api.revealAccount(id)).rejects.toThrow();
    await expect(api.unlockVault(generateVaultSecret())).rejects.toThrow();
    const second = new EachID("test-token", server.url.origin);
    await second.unlockVault(secret);
    expect(await second.revealAccount(id)).toEqual({
      username: login.username,
      password,
    });
    for (const sensitive of [login.username, login.password, password, secret])
      expect(requests.join("\n")).not.toContain(sensitive);
  } finally {
    server.stop(true);
  }
});

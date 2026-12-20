import { expect, type Page, type Request } from "@playwright/test";
import {
  generateVaultSecret,
  importVaultSecret,
  openCredential,
  sealCredential,
  type Binding,
  type Credential,
  type EncryptedEntry,
} from "../../packages/sdk/vault";

const origin = "http://127.0.0.1:3000";

// Register after the test's catch-all routes. Only the public fingerprint is
// sent on the wire. The test runner plays a second trusted device.
export async function prepareVault(page: Page) {
  const secret = generateVaultSecret();
  const vault = {
    workspaceId: crypto.randomUUID(),
    ...(await importVaultSecret(secret)),
  };
  const config = { workspaceId: vault.workspaceId, keyId: vault.keyId };
  await page.route(origin + "/v1/vault/config", (route) =>
    route.fulfill({ json: config }),
  );
  await page.route(origin + "/v1/vault/unlock", (route) => {
    const req = route.request();
    expect(req.method()).toBe("POST");
    expect(req.postDataJSON()).toEqual({ keyId: vault.keyId });
    return route.fulfill({ json: config });
  });
  return {
    async unlock() {
      await page.getByLabel("Vault key", { exact: true }).fill(secret);
      await page
        .getByRole("button", { name: "Unlock Vault", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Lock Vault", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() =>
          JSON.stringify([localStorage, sessionStorage]),
        ),
      ).not.toContain(secret);
    },
    async encrypt(
      row: Binding,
      credential: Credential,
    ): Promise<EncryptedEntry> {
      return { ...row, sealed: await sealCredential(vault, row, credential) };
    },
    async checkSave(
      req: Request,
      metadata: object,
      username: string,
      password: string,
    ) {
      const body = req.postDataJSON();
      expect(body).toEqual({
        ...metadata,
        id: expect.any(String),
        sealed: expect.any(Object),
      });
      expect(body.sealed).toEqual({
        version: 2,
        keyId: vault.keyId,
        iv: expect.any(String),
        ciphertext: expect.any(String),
      });
      expect(req.postData()).not.toContain(password);
      expect(req.postData()).not.toContain(username);
      const row = { ...body, label: body.service, revision: 1 };
      expect(await openCredential(vault, row)).toEqual({ username, password });
      return body.id as string;
    },
    decrypt: (row: EncryptedEntry) => openCredential(vault, row),
  };
}

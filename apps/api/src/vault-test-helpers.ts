import { expect } from "bun:test";
import {
  generateVaultSecret,
  importVaultSecret,
} from "../../../packages/sdk/vault";

export { encryptedLogin as sealedLogin } from "../../../packages/sdk/vault";

export async function unlockTestVault(
  request: (
    path: string,
    method: string,
    body: object,
  ) => Response | Promise<Response>,
  secret = generateVaultSecret(),
) {
  const local = await importVaultSecret(secret);
  const response = await request("/v1/vault/unlock", "POST", {
    keyId: local.keyId,
  });
  expect(response.ok).toBe(true);
  const config = await response.json();
  expect(config).toEqual({
    workspaceId: expect.any(String),
    keyId: local.keyId,
  });
  return { ...local, workspaceId: config.workspaceId as string };
}

import { accountService } from "@eachid/contracts";

export type VaultConfig = {
  workspaceId: string;
  keyId: string | null;
  permissions?: { reveal: boolean; save: boolean };
};
export type UnlockedVault = {
  workspaceId: string;
  keyId: string;
  key: CryptoKey;
};
export type Sealed = {
  version: 2;
  keyId: string;
  iv: string;
  ciphertext: string;
};
export type Binding = {
  id: string;
  identityId: string | null;
  label: string;
  revision: number;
};
export type EncryptedEntry = Binding & { sealed: Sealed };
export type Credential =
  | { username: string; password: string }
  | { value: string };

const utf8 = new TextEncoder();
function encode(data: Uint8Array) {
  let binary = "";
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}
function decode(text: string) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  if (encode(bytes) !== text) throw new Error("Invalid Vault encoding.");
  return bytes;
}

// A random key, never a password, Clerk session, or Vault API token.
export function generateVaultSecret() {
  return "eid_local_" + encode(crypto.getRandomValues(new Uint8Array(32)));
}
export async function importVaultSecret(secret: string) {
  if (!/^eid_local_[A-Za-z0-9+/]{43}=$/.test(secret))
    throw new Error("Invalid Vault key.");
  const raw = decode(secret.slice(10));
  try {
    const digest = await crypto.subtle.digest("SHA-256", raw);
    const keyId = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
    return { keyId, key };
  } finally {
    raw.fill(0);
  }
}

function params(
  vault: UnlockedVault,
  row: Binding,
  iv: Uint8Array<ArrayBuffer>,
) {
  const { id, revision, identityId, label } = row;
  if (
    !id ||
    !vault.workspaceId ||
    !label ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  )
    throw new Error("Invalid Vault context.");
  const additionalData = utf8.encode(
    JSON.stringify([
      "eachid:vault:v2",
      vault.workspaceId,
      vault.keyId,
      id,
      revision,
      identityId,
      label,
    ]),
  );
  return { name: "AES-GCM", iv, tagLength: 128, additionalData };
}

function credential(row: Binding, input: Credential): Credential {
  if (
    row.identityId === null &&
    "value" in input &&
    typeof input.value === "string"
  )
    return { value: input.value };
  if (
    row.identityId &&
    "username" in input &&
    typeof input.username === "string" &&
    typeof input.password === "string" &&
    input.password.length > 0 &&
    input.password.length <= 8192 &&
    input.username.length <= 254
  )
    return { username: input.username, password: input.password };
  throw new Error("Invalid Vault credential.");
}

export async function sealCredential(
  vault: UnlockedVault,
  row: Binding,
  value: Credential,
): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = utf8.encode(JSON.stringify(credential(row, value)));
  try {
    const ciphertext = await crypto.subtle.encrypt(
      params(vault, row, iv),
      vault.key,
      bytes,
    );
    return {
      version: 2,
      keyId: vault.keyId,
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(ciphertext)),
    };
  } finally {
    bytes.fill(0);
  }
}

export async function openCredential(
  vault: UnlockedVault,
  row: EncryptedEntry,
): Promise<Credential> {
  const { sealed } = row;
  if (
    sealed.version !== 2 ||
    sealed.keyId !== vault.keyId ||
    sealed.iv.length !== 16
  )
    throw new Error("Incorrect Vault key or version.");
  const iv = decode(sealed.iv);
  if (iv.length !== 12) throw new Error("Invalid Vault nonce.");
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      params(vault, row, iv),
      vault.key,
      decode(sealed.ciphertext),
    ),
  );
  try {
    return credential(
      row,
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } finally {
    bytes.fill(0);
  }
}

export async function encryptedLogin(
  vault: UnlockedVault,
  input: {
    identityId: string;
    service: string;
    username?: string;
    password: string;
    loginEmail?: string;
    accountId?: string;
    accountLabel?: string;
    status?: string;
  },
) {
  const service = accountService(input.service);
  const username = input.username?.trim() || input.loginEmail;
  if (!service || !username)
    throw new Error("Provide a website and username or login email.");
  const id = crypto.randomUUID();
  const identityId = input.identityId.toLowerCase();
  const sealed = await sealCredential(
    vault,
    { id, label: service.label, identityId, revision: 1 },
    { username, password: input.password },
  );
  // Explicit allowlist. Never spread the input into a network request.
  return {
    id,
    identityId,
    service: service.label,
    sealed,
    accountId: input.accountId,
    loginEmail: input.loginEmail,
    accountLabel: input.accountLabel,
    status: input.status,
  };
}

export async function encryptedReplacement(
  vault: UnlockedVault,
  row: EncryptedEntry,
  input: { password: string; revision: number; reason: "change" | "recovery" },
) {
  if (row.revision !== input.revision)
    throw new Error("Refresh this Vault entry before updating.");
  const current = await openCredential(vault, row);
  if (!("username" in current)) throw new Error("Expected a Vault login.");
  const sealed = await sealCredential(
    vault,
    { ...row, revision: row.revision + 1 },
    { username: current.username, password: input.password },
  );
  return { revision: row.revision, reason: input.reason, sealed };
}

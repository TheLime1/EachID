const encoder = new TextEncoder();
const encode = (value: ArrayBuffer | Uint8Array) =>
  Buffer.from(new Uint8Array(value)).toString("base64");
const decode = (value: string) => new Uint8Array(Buffer.from(value, "base64"));

// Historical environment variable name. This key is only for server-managed data.
export async function importVaultKey(base64: string) {
  const raw = decode(base64);
  if (raw.length !== 32 || encode(raw) !== base64) {
    throw new Error("The configured wrapping key must be 32 bytes encoded in base64");
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "wrapKey",
    "unwrapKey",
  ]);
}

type RecordKind = `credential:${string}` | "message" | "registrant" | "web-bot-auth" | "webhook" | "dns-approval" | "browser-use";
function parameters(
  iv: Uint8Array<ArrayBuffer>,
  workspaceId: string,
  id: string,
  kind: RecordKind,
  purpose: "key" | "value",
) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(
      `eachid:v1:${kind}:${workspaceId}:${id}:${purpose}`,
    ),
    tagLength: 128,
  };
}

export async function encryptValue(
  kek: CryptoKey,
  workspaceId: string,
  id: string,
  value: string,
  kind: RecordKind,
) {
  const dek = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const dataIv = crypto.getRandomValues(new Uint8Array(12));
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    parameters(dataIv, workspaceId, id, kind, "value"),
    dek,
    encoder.encode(value),
  );
  const wrappedKey = await crypto.subtle.wrapKey(
    "raw",
    dek,
    kek,
    parameters(wrapIv, workspaceId, id, kind, "key"),
  );
  return {
    wrappedKey: encode(wrappedKey),
    wrapIv: encode(wrapIv),
    ciphertext: encode(ciphertext),
    dataIv: encode(dataIv),
  };
}

export async function decryptValue(
  kek: CryptoKey,
  row: {
    id: string;
    workspaceId: string;
    wrappedKey: string;
    wrapIv: string;
    ciphertext: string;
    dataIv: string;
  },
  kind: RecordKind,
) {
  const dek = await crypto.subtle.unwrapKey(
    "raw",
    decode(row.wrappedKey),
    kek,
    parameters(decode(row.wrapIv), row.workspaceId, row.id, kind, "key"),
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    parameters(decode(row.dataIv), row.workspaceId, row.id, kind, "value"),
    dek,
    decode(row.ciphertext),
  );
  return new TextDecoder().decode(plaintext);
}

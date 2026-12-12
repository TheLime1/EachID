import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { eq } from "drizzle-orm";
import { decryptValue, encryptValue } from "./crypto";
import { botSigningKeys } from "./schema";
import type { Database } from "./types";

const authority = "eachid.dev";
const origin = "https://" + authority;
const directory = origin + "/.well-known/http-message-signatures-directory";
const directoryTag = "http-message-signatures-directory";
const blog = origin + "/blog.md";
const dns = "https://cloudflare-dns.com/dns-query";

// All replicas read the same encrypted key. On first use, concurrent inserts
// race on the primary key and every process reads back the winning key.
export async function loadBotKey(db: Database, kek: CryptoKey, id = authority) {
  const read = () =>
    db.select().from(botSigningKeys).where(eq(botSigningKeys.id, id));
  let [row] = await read();
  if (!row) {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pkcs8 = privateKey
      .export({ type: "pkcs8", format: "der" })
      .toString("base64");
    const fields = await encryptValue(kek, "site", id, pkcs8, "web-bot-auth");
    await db
      .insert(botSigningKeys)
      .values({ id, ...fields })
      .onConflictDoNothing();
    [row] = await read();
  }
  const secret = await decryptValue(
    kek,
    { ...row, workspaceId: "site" },
    "web-bot-auth",
  );
  return createPrivateKey({
    key: Buffer.from(secret, "base64"),
    format: "der",
    type: "pkcs8",
  });
}

type Transport = (request: Request) => Promise<Response>;

export function createBotIdentity(
  privateKey: KeyObject,
  send: Transport = fetch,
) {
  if (privateKey.asymmetricKeyType !== "ed25519")
    throw new Error("Expected an Ed25519 key");
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  if (!x) throw new Error("Missing Ed25519 public key");
  // RFC 8037 §A.3 requires precisely these members, sorted by name.
  const jwk = { crv: "Ed25519", kty: "OKP", x };
  const kid = createHash("sha256")
    .update(JSON.stringify(jwk))
    .digest("base64url");
  const body = JSON.stringify({ keys: [{ ...jwk, kid, use: "sig" }] });
  const digest =
    "sha-256=:" + createHash("sha256").update(body).digest("base64") + ":";

  function signature(
    tag: string,
    fields: [string, string][],
    lifetime: number,
  ) {
    const created = Math.floor(Date.now() / 1000);
    const nonce = randomBytes(24).toString("base64url");
    const names = fields.map(([name]) => name).join(" ");
    const params = `(${names});alg="ed25519";keyid="${kid}";nonce="${nonce}";tag="${tag}";created=${created};expires=${created + lifetime}`;
    const base = [
      ...fields.map(([name, value]) => name + ": " + value),
      '"@signature-params": ' + params,
    ].join("\n");
    const bytes = sign(null, Buffer.from(base), privateKey);
    return {
      "Signature-Input": "sig1=" + params,
      Signature: "sig1=:" + bytes.toString("base64") + ":",
    };
  }

  function directoryResponse() {
    return new Response(body, {
      headers: {
        "Content-Type": "application/http-message-signatures-directory+json",
        "Content-Digest": digest,
        "Cache-Control": "public, max-age=300, no-transform",
        ...signature(
          directoryTag,
          [
            ['"@authority";req', authority],
            ['"content-digest"', digest],
          ],
          600,
        ),
      },
    });
  }

  // RFC 9421 components are constructed only from fixed, bodyless HTTPS
  // requests. No user-controlled URL, credential or request header is forwarded.
  function signedGet(url: URL, signal?: AbortSignal | null) {
    const cloudflare = url.origin + url.pathname === dns;
    if (
      url.username ||
      url.password ||
      url.hash ||
      (!cloudflare && url.href !== blog)
    )
      throw new Error("Unexpected bot destination");
    // Cloudflare requires the quoted-string profile. The IETF draft uses a
    // dictionary whose member names match the signature labels.
    const agent = JSON.stringify(cloudflare ? origin : directory);
    const headers = {
      Accept: cloudflare ? "application/dns-json" : "text/markdown",
      "User-Agent": "EachIDBot/1.0 (+https://eachid.dev/docs)",
      "Signature-Agent": cloudflare ? agent : "sig1=" + agent,
      ...signature(
        "web-bot-auth",
        [
          ['"@authority"', url.host],
          ['"@method"', "GET"],
          ['"@path"', url.pathname],
          ['"@query"', url.search || "?"],
          [
            cloudflare ? '"signature-agent"' : '"signature-agent";key="sig1"',
            agent,
          ],
        ],
        60,
      ),
    };
    return send(new Request(url, { headers, redirect: "error", signal }));
  }

  return {
    directoryResponse,
    resolveDns(url: URL, init: RequestInit) {
      if (
        url.origin + url.pathname !== dns ||
        (init.method && init.method !== "GET") ||
        init.body != null
      )
        throw new Error("Unexpected DNS request");
      return signedGet(url, init.signal);
    },
    async readBlog() {
      const response = await signedGet(
        new URL(blog),
        AbortSignal.timeout(4000),
      );
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("text/markdown")
      )
        throw new Error("Blog index unavailable");
      return response.text();
    },
  };
}

export function siteBot(db: Database, kek: CryptoKey) {
  let ready: Promise<ReturnType<typeof createBotIdentity>> | undefined;
  const identity = () =>
    (ready ??= loadBotKey(db, kek)
      .then((key) => createBotIdentity(key))
      .catch((error) => {
        ready = undefined;
        throw error;
      }));
  return {
    directoryResponse: async () => (await identity()).directoryResponse(),
    resolveDns: async (url: URL, init: RequestInit) =>
      (await identity()).resolveDns(url, init),
    readBlog: async () => (await identity()).readBlog(),
  };
}

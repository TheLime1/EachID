import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { decryptValue, encryptValue } from "./crypto";

// Public PKCE client. No shared Cloudflare account or long-lived customer token.
const clientId = "22513ab8b5d4d095510b188feca211b5";
const redirect = "https://eachid.dev/workspace/cloudflare";
const auth = "https://dash.cloudflare.com/oauth2/";
const api = "https://api.cloudflare.com/client/v4/zones";
type Claim = {
  id: string;
  workspaceId: string;
  zone: string;
  name: string;
  value: string;
};
type Send = (url: string, init: RequestInit) => Promise<Response>;
const nonce = () => randomBytes(32).toString("base64url");

export async function cloudflareApproval(key: CryptoKey, claim: Claim) {
  const verifier = nonce();
  const state = nonce();
  const proof = await encryptValue(
    key,
    claim.workspaceId,
    claim.id,
    JSON.stringify({
      verifier,
      state,
      zone: claim.zone,
      name: claim.name,
      value: claim.value,
      expires: Date.now() + 600_000,
    }),
    "dns-approval",
  );
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "zone.read dns.write",
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { url: auth + "auth?" + params, state, proof };
}

const encoded = z.string().min(1).max(2048);
const approval = z.strictObject({
  state: z.string().length(43),
  code: z.string().min(1).max(4096),
  proof: z.strictObject({
    wrappedKey: encoded,
    wrapIv: encoded,
    dataIv: encoded,
    ciphertext: z.string().max(4096),
  }),
});
const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
});
const zones = z.object({
  success: z.literal(true),
  result: z
    .array(
      z.object({
        id: z.string().regex(/^[a-f0-9]{32}$/),
        name: z.string(),
        status: z.string(),
      }),
    )
    .length(1),
});

export async function finishApproval(
  key: CryptoKey,
  claim: Claim,
  input: unknown,
  send: Send = fetch,
) {
  const parsed = approval.safeParse(input);
  if (!parsed.success) return { valid: false } as const;
  const { proof, state, code } = parsed.data;
  let verifier: string;
  try {
    const data = JSON.parse(
      await decryptValue(
        key,
        {
          ...proof,
          workspaceId: claim.workspaceId,
          id: claim.id,
        },
        "dns-approval",
      ),
    );
    if (
      data.state !== state ||
      data.name !== claim.name ||
      data.zone !== claim.zone ||
      data.value !== claim.value ||
      data.expires < Date.now()
    )
      return { valid: false } as const;
    verifier = data.verifier;
  } catch {
    return { valid: false } as const;
  }
  function post(endpoint: string, data: Record<string, string>) {
    return send(auth + endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ client_id: clientId, ...data }),
    });
  }
  let issued: z.infer<typeof tokens> | undefined;
  let saved = false;
  let revoked = true;
  try {
    const exchange = await post("token", {
      code,
      grant_type: "authorization_code",
      code_verifier: verifier,
      redirect_uri: redirect,
    });
    if (!exchange.ok) throw new Error();
    issued = tokens.parse(await exchange.json());
    const headers = {
      Authorization: "Bearer " + issued.access_token,
      "Content-Type": "application/json",
    };
    const lookup = await send(
      api + "?" + new URLSearchParams({ name: claim.zone, status: "active" }),
      {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!lookup.ok) throw new Error();
    const [zone] = zones.parse(await lookup.json()).result;
    if (zone.name !== claim.zone || zone.status !== "active") throw new Error();
    // The browser never supplies the record or zone. Only add this existing
    // workspace challenge. Never replace, delete or import a user's DNS records.
    const create = await send(api + "/" + zone.id + "/dns_records", {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        type: "TXT",
        name: claim.name,
        content: JSON.stringify(claim.value),
        ttl: 1,
      }),
    });
    const data = await create.json();
    saved = create.ok && data?.success === true;
  } catch {
    // Provider error bodies can contain sensitive data. Return only status flags.
  } finally {
    if (issued) {
      const results = await Promise.allSettled([
        post("revoke", {
          token: issued.access_token,
          token_type_hint: "access_token",
        }),
        ...(issued.refresh_token
          ? [
              post("revoke", {
                token: issued.refresh_token,
                token_type_hint: "refresh_token",
              }),
            ]
          : []),
      ]);
      revoked = results.every((r) => r.status === "fulfilled" && r.value.ok);
    }
  }
  return { valid: true, saved, revoked } as const;
}

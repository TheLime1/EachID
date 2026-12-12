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
  records: { name: string; type: "TXT" | "MX"; value: string; priority?: number }[];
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
      records: claim.records,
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

// Cloudflare can return a TXT record as multiple quoted strings.
function txtContent(content: string): string {
  if (!content.startsWith('"')) return content;
  const parts = content.match(/"(?:[^"\\]|\\.)*"/g);
  if (!parts || parts.join(" ") !== content) throw new Error();
  return parts.map(part => JSON.parse(part)).join("");
}

const page = z.object({
  success: z.literal(true),
  result: z.array(z.object({
    name: z.string(), type: z.string(), content: z.string(),
    priority: z.number().nullable().optional(),
  })),
  result_info: z.object({ total_count: z.number().int() }),
});

async function addMissingRecords(claim: Claim, endpoint: string, headers: Record<string, string>, send: Send) {
  // Read both names again after consent. Never edit or delete existing records.
  const pending = new Set(claim.records);
  const names = [...new Set(claim.records.map(record => record.name))];
  const options = () => ({ headers, redirect: "error" as const, signal: AbortSignal.timeout(8000) });
  const groups = await Promise.all(names.map(async name => {
    if (name !== claim.zone && !name.endsWith("." + claim.zone)) throw new Error();
    const query = new URLSearchParams({ name, per_page: "100" });
    const res = await send(endpoint + "?" + query, { ...options(), method: "GET" });
    if (!res.ok) throw new Error();
    const { result, result_info } = page.parse(await res.json());
    if (result_info.total_count !== result.length || result.some(r => r.name !== name)) throw new Error();
    return result;
  }));
  for (const { name, type, content, priority } of groups.flat()) {
    if (type === "CNAME" || (type === "NS" && name !== claim.zone)) return "conflict";
    if (type !== "TXT" && type !== "MX") continue;
    const value = type === "MX" ? content.toLowerCase().replace(/\.$/, "")
      : txtContent(content);
    const match = claim.records.find(r => r.name === name && r.type === type && r.value === value
      && (type !== "MX" || r.priority === priority));
    if (match) pending.delete(match);
    else if (type === "MX" || /^(?:eachid-verification|forward-email(?:-site-verification)?)=/i.test(value))
      return "conflict";
  }
  if (pending.size) {
    const posts = [...pending].map(({ type, name, value, priority }) => ({
      type, name, content: type === "TXT" ? JSON.stringify(value) : value, priority, ttl: 1,
    }));
    const res = await send(endpoint + "/batch", {
      ...options(), method: "POST", body: JSON.stringify({ posts }),
    });
    if (!res.ok || (await res.json())?.success !== true) throw new Error();
  }
  return "saved";
}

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
      data.zone !== claim.zone ||
      JSON.stringify(data.records) !== JSON.stringify(claim.records) ||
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
  let outcome: "saved" | "conflict" | undefined;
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
    outcome = await addMissingRecords(claim, api + "/" + zone.id + "/dns_records", headers, send);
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
  return { valid: true, saved: outcome === "saved", conflict: outcome === "conflict", revoked } as const;
}

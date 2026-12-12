import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createBotIdentity } from "./web-bot-auth";
import { documentationAgentRoutes } from "./documentation-a2a";
import { hasOwnershipProof } from "./domains";

const { privateKey } = generateKeyPairSync("ed25519");
const directory =
  "https://eachid.dev/.well-known/http-message-signatures-directory";
const hash = (s: string) => createHash("sha256").update(s);

// Verify as a receiver using WebCrypto, the advertised JWK, and independently
// reconstructed signature bases. Never pass the private key to this code.
async function readDirectory(response: Response) {
  expect(response.headers.get("content-type")).toBe(
    "application/http-message-signatures-directory+json",
  );
  const body = await response.text();
  const { keys } = JSON.parse(body);
  expect(keys).toHaveLength(1);
  const jwk = keys[0];
  expect(Object.keys(jwk).sort()).toEqual(["crv", "kid", "kty", "use", "x"]);
  expect(jwk).toMatchObject({ crv: "Ed25519", kty: "OKP", use: "sig" });
  const kid = hash(
    JSON.stringify({ crv: "Ed25519", kty: "OKP", x: jwk.x }),
  ).digest("base64url");
  expect(jwk.kid).toBe(kid);
  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", false, [
    "verify",
  ]);
  const digest = "sha-256=:" + hash(body).digest("base64") + ":";
  expect(response.headers.get("content-digest")).toBe(digest);
  const validate = (headers: Headers, base: string, tag: string) => {
    const input = headers.get("signature-input")!;
    expect(input).toStartWith("sig1=(");
    expect(input).toContain(';keyid="' + kid + '"');
    expect(input).toContain(';tag="' + tag + '"');
    expect(input).toContain(';alg="ed25519"');
    const created = Number(/;created=(\d+)/.exec(input)?.[1]);
    const expires = Number(/;expires=(\d+)/.exec(input)?.[1]);
    const now = Math.floor(Date.now() / 1000);
    expect(created).toBeLessThanOrEqual(now);
    expect(expires).toBeGreaterThan(now);
    expect(expires - created).toBe(tag === "web-bot-auth" ? 60 : 600);
    const sig = /^sig1=:([a-zA-Z0-9+/]+=*):$/.exec(headers.get("signature")!)!;
    return crypto.subtle.verify(
      "Ed25519",
      key,
      Buffer.from(sig[1], "base64"),
      new TextEncoder().encode(
        base + '\n"@signature-params": ' + input.slice(5),
      ),
    );
  };
  const proof = '"@authority";req: eachid.dev\n"content-digest": ' + digest;
  expect(response.headers.get("signature-input")).toStartWith(
    'sig1=("@authority";req "content-digest")',
  );
  expect(
    await validate(
      response.headers,
      proof,
      "http-message-signatures-directory",
    ),
  ).toBe(true);
  expect(
    await validate(
      response.headers,
      proof.replace("eachid.dev", "example.org"),
      "http-message-signatures-directory",
    ),
  ).toBe(false);
  return (headers: Headers, base: string) =>
    validate(headers, base, "web-bot-auth");
}

test("DNS lookups send a Cloudflare-compatible signature over the exact GET and fresh parameters", async () => {
  const sent: Request[] = [];
  const bot = createBotIdentity(privateKey, async (request) => {
    sent.push(request);
    return Response.json({ Status: 3 });
  });
  const verify = await readDirectory(bot.directoryResponse());
  const record = { name: "_eachid.example.org", value: "test" };
  for (let n = 0; n < 2; n++) await hasOwnershipProof(record, bot.resolveDns);
  const [a, b] = sent;
  expect(a.redirect).toBe("error");
  expect(a.headers.get("accept")).toBe("application/dns-json");
  expect(a.headers.get("signature-agent")).toBe('"https://eachid.dev"');
  expect(a.headers.get("signature-input")).toStartWith(
    'sig1=("@authority" "@method" "@path" "@query" "signature-agent")',
  );
  expect(a.headers.get("signature-input")).not.toBe(
    b.headers.get("signature-input"),
  );
  const base = [
    '"@authority": cloudflare-dns.com',
    '"@method": GET',
    '"@path": /dns-query',
    '"@query": ?name=_eachid.example.org&type=TXT',
    '"signature-agent": ' + a.headers.get("signature-agent"),
  ].join("\n");
  expect(await verify(a.headers, base)).toBe(true);
  for (const change of [
    "GET",
    "_eachid",
    "cloudflare-dns.com",
    "/dns-query",
    "eachid.dev",
  ]) {
    expect(await verify(a.headers, base.replace(change, "altered"))).toBe(
      false,
    );
  }
});

test("the A2A agent signs the live blog request using the IETF dictionary member and coalesces reads", async () => {
  const sent: Request[] = [];
  const bot = createBotIdentity(privateKey, async (request) => {
    sent.push(request);
    return new Response("# Live guide", {
      headers: { "Content-Type": "text/markdown; charset=utf-8" },
    });
  });
  const app = documentationAgentRoutes(bot.readBlog);
  const ask = () =>
    app.request("/a2a", {
      method: "POST",
      headers: {
        "A2A-Version": "1.0",
        "Content-Type": "application/json",
        Authorization: "Bearer private",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "SendMessage",
        params: {
          message: {
            messageId: "test",
            role: "ROLE_USER",
            parts: [{ text: "Blog posts at https://example.com" }],
          },
        },
      }),
    });
  for (const reply of await Promise.all([ask(), ask()]))
    expect(await reply.text()).toContain("# Live guide");
  expect(sent).toHaveLength(1);
  const [request] = sent;
  expect(request.url).toBe("https://eachid.dev/blog.md");
  expect(request.redirect).toBe("error");
  expect(request.headers.get("authorization")).toBeNull();
  expect(request.headers.get("signature-agent")).toBe(
    'sig1="' + directory + '"',
  );
  expect(request.headers.get("signature-input")).toStartWith(
    'sig1=("@authority" "@method" "@path" "@query" "signature-agent";key="sig1")',
  );
  const verify = await readDirectory(bot.directoryResponse());
  const base = [
    '"@authority": eachid.dev',
    '"@method": GET',
    '"@path": /blog.md',
    '"@query": ?',
    '"signature-agent";key="sig1": "' + directory + '"',
  ].join("\n");
  expect(await verify(request.headers, base)).toBe(true);
});

test("the bot refuses other destinations, credentials, methods and request bodies", () => {
  const bot = createBotIdentity(privateKey, async () => {
    throw new Error("unexpected fetch");
  });
  for (const url of [
    "https://example.org/dns-query",
    "http://cloudflare-dns.com/dns-query",
    "https://cloudflare-dns.com/other",
    "https://x@cloudflare-dns.com/dns-query",
    "https://cloudflare-dns.com/dns-query#frag",
  ]) {
    expect(() => bot.resolveDns(new URL(url), {})).toThrow();
  }
  const dns = new URL("https://cloudflare-dns.com/dns-query");
  expect(() => bot.resolveDns(dns, { method: "POST" })).toThrow();
  expect(() => bot.resolveDns(dns, { body: "payload" })).toThrow();
});

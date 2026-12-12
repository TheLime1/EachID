import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { importVaultKey } from "./crypto";
import { cloudflareApproval, finishApproval } from "./cloudflare-dns";

const claim = {
  workspaceId: crypto.randomUUID(),
  id: crypto.randomUUID(),
  zone: "example.com",
  name: "_eachid.mail.example.com",
  value: "eachid-verification=example",
};
const key = await importVaultKey(randomBytes(32).toString("base64"));

test("Cloudflare approval is bound to the tab, workspace, domain, zone and existing TXT value", async () => {
  const { state, proof } = await cloudflareApproval(key, claim);
  const input = { state, proof, code: "test" };
  let calls = 0;
  const send = async () => {
    calls++;
    return Response.json({});
  };
  for (const invalid of [
    { ...input, state: "x".repeat(43) },
    { ...input, record: {} },
    { ...input, proof: { ...proof, ciphertext: "invalid" } },
  ])
    expect((await finishApproval(key, claim, invalid, send)).valid).toBe(false);
  for (const field of Object.keys(claim))
    expect(
      (await finishApproval(key, { ...claim, [field]: "other" }, input, send))
        .valid,
    ).toBe(false);
  expect(calls).toBe(0);
});

test("Cloudflare adds just the TXT proof with PKCE, rejects unrelated zones and revokes access even on failure", async () => {
  for (const scenario of ["ok", "foreign", "api-error", "revoke-error"]) {
    const { state, proof, url } = await cloudflareApproval(key, claim);
    const params = new URL(url).searchParams;
    expect(params.get("scope")).toBe("zone.read dns.write");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("state")).toBe(state);
    const zone = "a".repeat(32);
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const result = await finishApproval(
      key,
      claim,
      { state, proof, code: "test" },
      async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith("/token"))
          return Response.json({ access_token: "opaque-token" });
        if (url.endsWith("/revoke"))
          return new Response(null, {
            status: scenario === "revoke-error" ? 500 : 200,
          });
        if (init.method === "GET")
          return Response.json({
            success: true,
            result: [
              {
                id: zone,
                status: "active",
                name: scenario === "foreign" ? "wrong.example" : claim.zone,
              },
            ],
          });
        if (scenario === "api-error") throw new Error("unavailable");
        return Response.json({ success: true });
      },
    );
    expect(result).toEqual({
      valid: true,
      saved: ["ok", "revoke-error"].includes(scenario),
      revoked: scenario !== "revoke-error",
    });
    const body = calls[0].init.body as URLSearchParams;
    expect(
      createHash("sha256")
        .update(body.get("code_verifier")!)
        .digest("base64url"),
    ).toBe(params.get("code_challenge")!);
    expect(body.get("redirect_uri")).toBe(
      "https://eachid.dev/workspace/cloudflare",
    );
    expect(calls[1].url).toBe(
      "https://api.cloudflare.com/client/v4/zones?name=example.com&status=active",
    );
    expect(calls.length).toBe(scenario === "foreign" ? 3 : 4);
    if (scenario !== "foreign") {
      expect(calls[2].init.method).toBe("POST");
      expect(calls[2].url).toBe(
        "https://api.cloudflare.com/client/v4/zones/" + zone + "/dns_records",
      );
      expect(JSON.parse(String(calls[2].init.body))).toEqual({
        type: "TXT",
        name: claim.name,
        content: '"' + claim.value + '"',
        ttl: 1,
      });
    }
    expect(calls.at(-1)?.url).toBe("https://dash.cloudflare.com/oauth2/revoke");
    expect((calls.at(-1)?.init.body as URLSearchParams).get("token")).toBe(
      "opaque-token",
    );
  }
});

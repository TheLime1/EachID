import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { importVaultKey } from "./crypto";
import { cloudflareApproval, finishApproval } from "./cloudflare-dns";

const claim = {
  workspaceId: crypto.randomUUID(),
  id: crypto.randomUUID(),
  zone: "example.com",
  records: [
    { type: "TXT", name: "_eachid.mail.example.com", value: "eachid-verification=example" },
    { type: "TXT", name: "mail.example.com", value: "forward-email=/^([a-z0-9._-]+)$/:agent+test-$1@inbox.eachid.dev" },
    { type: "MX", name: "mail.example.com", value: "mx1.forwardemail.net", priority: 0 },
    { type: "MX", name: "mail.example.com", value: "mx2.forwardemail.net", priority: 0 },
  ] as const satisfies { type: "TXT" | "MX"; name: string; value: string; priority?: number }[],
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
  const changed = { ...claim, records: claim.records.map((record, i) =>
    i === 1 ? { ...record, value: "forward-email=changed" } : record) };
  expect((await finishApproval(key, changed, input, send)).valid).toBe(false);
  for (const field of Object.keys(claim))
    expect(
      (await finishApproval(key, { ...claim, [field]: "other" }, input, send))
        .valid,
    ).toBe(false);
  expect(calls).toBe(0);
});

test("Cloudflare approval only adds missing records, fails closed and revokes both tokens", async () => {
  const posts = claim.records.map(r => ({
    type: r.type, name: r.name, ttl: 1,
    content: r.type === "TXT" ? JSON.stringify(r.value) : r.value, ...(r.type === "MX" && {priority: r.priority}),
  }));
  const extra = { type: "TXT", name: "mail.example.com", content: "v=spf1 -all" };
  const conflicts = {
    mx: { ...posts[2], content: "other.example.com." },
    priority: { ...posts[2], priority: 10 },
    rule: { ...extra, content: '"forward-email=other"' },
    proof: { ...posts[0], content: "eachid-verification=other" },
    alias: { ...extra, type: "CNAME" },
    delegation: { ...extra, type: "NS" },
  };
  for (const scenario of ["ok", "partial", "complete", "truncated", "foreign", "api-error", "revoke-error", ...Object.keys(conflicts)]) {
    const conflict = conflicts[scenario as keyof typeof conflicts];
    const existing = [extra, ...(conflict ? [conflict] : [])];
    existing.push({ ...extra, content: '"v=spf1 " "-all"' });
    if (scenario === "complete") existing.push(...posts);
    if (scenario === "partial") existing.push(posts[0], { ...posts[2], content: "MX1.forwardemail.net." });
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
          return Response.json({ access_token: "opaque-token", refresh_token: "refresh" });
        if (url.endsWith("/revoke"))
          return new Response(null, {
            status: scenario === "revoke-error" ? 500 : 200,
          });
        if (init.method === "GET" && url.includes("/dns_records?")) {
          const name = new URL(url).searchParams.get("name");
          const result = existing.filter(r => r.name === name);
          return Response.json({ success: true, result, result_info: {
            total_count: result.length + Number(scenario === "truncated"),
          }});
        }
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
      saved: ["ok", "partial", "complete", "revoke-error"].includes(scenario),
      conflict: Boolean(conflict),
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
    const writes = calls.filter(call => call.init.method === "POST" && call.url.includes("/zones/"));
    if (["ok", "partial", "api-error", "revoke-error"].includes(scenario)) {
      expect(writes).toHaveLength(1);
      expect(writes[0].url).toBe("https://api.cloudflare.com/client/v4/zones/" + zone + "/dns_records/batch");
      expect(JSON.parse(String(writes[0].init.body))).toEqual({
        posts: scenario === "partial" ? [posts[1], posts[3]] : posts,
      });
    } else expect(writes).toHaveLength(0);
    expect(calls.filter(c => c.url === "https://dash.cloudflare.com/oauth2/revoke")
      .map(c => (c.init.body as URLSearchParams).get("token"))).toEqual(["opaque-token", "refresh"]);
  }
});

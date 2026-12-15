import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { finishOutlook, outlookDigest, startOutlook } from "./outlook";

const config = { clientId: "client-id", clientSecret: "client-test-secret", frontendOrigin: "https://eachid.dev" };
const binding = { workspaceId: crypto.randomUUID(), destination: "my-user.forward@eachid.email" };
const mailbox = "owner@outlook.com";
const graph = "https://graph.microsoft.com/v1.0/me";
const rules = graph + "/mailFolders/inbox/messageRules";
const oauth = "https://login.microsoftonline.com/consumers/oauth2/v2.0/";
const existing = {
  id: "AAQ+5/=",
  displayName: "EachID - " + binding.destination,
  isEnabled: true,
  sequence: 1,
  actions: { redirectTo: [{ emailAddress: { address: binding.destination } }], stopProcessingRules: false },
};
const unrelated = {
  id: "unrelated", displayName: "Categories", isEnabled: true, actions: { assignCategories: ["Finance"] },
};

function begin(b = binding) {
  const { url, digest, expiresAt } = startOutlook(config, b);
  const params = new URL(url).searchParams;
  const input = { state: params.get("state")!, code: "test-auth-code" };
  return { url, params, input, digest, expiresAt };
}

type Send = NonNullable<Parameters<typeof finishOutlook>[3]>;
function mockGraph(...responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const send: Send = async (url, init) => {
    calls.push({ url, init });
    if (url === oauth + "token") return Response.json({ access_token: "token-stub" });
    if (url === graph + "?$select=mail") return Response.json({ mail: mailbox.toUpperCase() });
    return responses.shift() ?? new Response(null, { status: 500 });
  };
  return { calls, send };
}

test("Outlook uses the consumer endpoint and binds PKCE to the workspace, address, operation and state", async () => {
  const { url, params, input, digest, expiresAt } = begin();
  expect(url.startsWith(oauth + "authorize?")).toBe(true);
  expect(url.includes(config.clientSecret)).toBe(false);
  expect(params.get("redirect_uri")).toBe(config.frontendOrigin + "/workspace");
  expect(params.get("response_mode")).toBe("fragment");
  expect(params.get("response_type")).toBe("code");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("scope")?.split(" ")).toEqual([
    "https://graph.microsoft.com/User.Read", "https://graph.microsoft.com/MailboxSettings.Read",
    "https://graph.microsoft.com/MailboxSettings.ReadWrite",
  ]);
  expect(input.state).toMatch(/^eachid-outlook-[\w-]{43}$/);
  expect(outlookDigest(input.state)).toBe(digest);
  expect(begin().digest).not.toBe(digest);
  expect(expiresAt.valueOf() - Date.now()).toBeGreaterThan(590000);
  expect(expiresAt.valueOf() - Date.now()).toBeLessThanOrEqual(600000);
  for (const other of [
    binding, { ...binding, workspaceId: crypto.randomUUID() },
    { ...binding, destination: "other.forward@eachid.email" }, { ...binding, disconnect: mailbox },
  ]) {
    const exchange = new URLSearchParams();
    await expect(finishOutlook(config, other, input, async (_url, init) => {
      for (const [key, value] of init.body as URLSearchParams) exchange.set(key, value);
      return new Response(null, { status: 400 });
    })).rejects.toMatchObject({ status: 502 });
    expect(exchange.get("redirect_uri")).toBe(params.get("redirect_uri"));
    expect(exchange.get("client_secret")).toBe(config.clientSecret);
    const verifier = exchange.get("code_verifier")!;
    expect(url.includes(verifier)).toBe(false);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(params.get("code_challenge") === challenge).toBe(other === binding);
  }
});

test("Outlook installs only the locked unconditional redirect and preserves other rules", async () => {
  const { calls, send } = mockGraph(Response.json({ value: [unrelated] }), Response.json(existing, { status: 201 }));
  const result = await finishOutlook(config, binding, begin().input, send);
  expect(result).toEqual({ email: mailbox, connected: true });
  expect(calls.map(c => [c.init.method, c.url])).toEqual([
    ["POST", oauth + "token"], ["GET", graph + "?$select=mail"], ["GET", rules], ["POST", rules],
  ]);
  for (const { init } of calls) expect(init.redirect).toBe("error");
  for (const { init } of calls.slice(1)) expect(new Headers(init.headers).get("authorization")).toBe("Bearer token-stub");
  const { id, ...expected } = existing;
  expect(JSON.parse(String(calls[3].init.body))).toEqual(expected);
});

test("Outlook detects an existing rule across pages and disconnects only its exact match", async () => {
  for (const disconnect of [undefined, mailbox]) {
    const next = rules + "?$skip=1";
    const { send, calls } = mockGraph(
      Response.json({ value: [unrelated], "@odata.nextLink": next }),
      Response.json({ value: [existing] }), new Response(null, { status: 204 }),
    );
    const b = { ...binding, disconnect };
    expect(await finishOutlook(config, b, begin(b).input, send)).toEqual({ email: mailbox, connected: !disconnect });
    expect(calls.slice(3).map(c => [c.init.method, c.url])).toEqual([
      ["GET", next], ...(disconnect ? [["DELETE", rules + "/AAQ%2B5%2F%3D"]] : []),
    ]);
  }
  const b = { ...binding, disconnect: mailbox };
  const { send, calls } = mockGraph(Response.json({ value: [unrelated] }));
  expect(await finishOutlook(config, b, begin(b).input, send)).toEqual({ email: mailbox, connected: false });
  expect(calls.length).toBe(3);
});

test("Outlook refuses to overwrite or delete ambiguous, renamed or edited rules", async () => {
  const other = { ...unrelated, actions: { redirectTo: [{ emailAddress: { address: "other.forward@eachid.email" } }] } };
  const mock = mockGraph(Response.json({ value: [other] }));
  await expect(finishOutlook(config, binding, begin().input, mock.send)).rejects.toMatchObject({ status: 409 });
  expect(mock.calls.length).toBe(3);
  for (const value of [
    [existing, existing], [{ ...existing, displayName: "custom" }],
    [{ ...existing, conditions: { sentOnlyToMe: true } }],
    [{ ...existing, actions: { ...existing.actions, delete: true } }],
    [{ ...existing, actions: { redirectTo: [{ emailAddress: { address: "other@example.test" } }] } }],
    [{ ...existing, actions: { forwardTo: existing.actions.redirectTo } }],
  ]) {
    for (const disconnect of [undefined, mailbox]) {
      const { send, calls } = mockGraph(Response.json({ value }));
      const b = { ...binding, disconnect };
      await expect(finishOutlook(config, b, begin(b).input, send)).rejects.toMatchObject({ status: 409 });
      expect(calls.length).toBe(3);
    }
  }
});

test("Outlook rejects mismatched accounts, insecure redirects, malformed callbacks and unsafe pagination", async () => {
  const { input } = begin();
  expect(() => startOutlook({ ...config, frontendOrigin: "http://eachid.dev" }, binding)).toThrow();
  expect(() => startOutlook(config, { ...binding, destination: "user@other.test" })).toThrow();
  const { send, calls } = mockGraph(Response.json({ value: [], "@odata.nextLink": "https://example.test" }));
  await expect(finishOutlook(config, binding, { ...input, state: "bad" }, send)).rejects.toMatchObject({ status: 400 });
  expect(calls.length).toBe(0);
  const b = { ...binding, disconnect: "wrong@outlook.com" };
  await expect(finishOutlook(config, b, begin(b).input, send)).rejects.toMatchObject({ status: 409 });
  expect(calls.length).toBe(2);
  await expect(finishOutlook(config, binding, input, send)).rejects.toMatchObject({ status: 502 });
  expect(calls.length).toBe(5);
  for (const failed of [
    async () => { throw new Error("token-stub"); },
    async () => Response.json({ error_description: "token-stub" }, { status: 400 }),
  ]) {
    await expect(finishOutlook(config, binding, input, failed)).rejects.toThrow(/^Could not confirm forwarding\./);
  }
});

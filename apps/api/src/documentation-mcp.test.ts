import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { createApp } from "./app";
import type { Database } from "./types";
import staticCard from "../../web/public/.well-known/mcp/server-card.json";
import { mcpTools, mcpUrl } from "@eachid/contracts/mcp";
import { clerkMcpAuth } from "./mcp-auth";
import { callWorkspaceTool, type Dispatch } from "./mcp-tools";
import { codexConfig, codexLogin, containsInternalDetails } from "../../../tests/public-docs";
import type { ClerkClient } from "@clerk/backend";

const origin = "https://eachid.dev";
const expectedScopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"];
const challengeHeader =
  'Bearer resource_metadata="https://api.eachid.dev/.well-known/oauth-protected-resource/mcp", scope="' +
  expectedScopes.join(" ") + '"';
let listener: Bun.Server<undefined>;
let endpoint: URL;
const reports: Array<{ path: string; body: string }> = [];

beforeAll(async () => {
  const app = createApp({
    db: new Proxy({} as Database, {
      get() {
        throw new Error("Unexpected database access");
      },
    }),
    authenticate: async () => {
      throw new Error("Unexpected Clerk request");
    },
    origins: [origin],
    mcpAuth: {
      issuer: "https://clerk.eachid.dev",
      resource: mcpUrl,
      telemetry: {
        secretKey: crypto.randomUUID(),
        fetch: (async (url, init) => {
          const path = new URL(String(url)).pathname;
          reports.push({ path, body: String(init?.body) });
          return Response.json(path === "/v1/feedback"
            ? { id: "feedback_test", created_at: new Date().toISOString() } : {});
        }) as typeof fetch,
      },
      verify: async (token, audience) =>
        (token === "read-only" || token === "full") && audience === mcpUrl
          ? { userId: "user_example", scopes: token === "full" ? expectedScopes : ["inboxes:read"], clientId: "test-client", id: "test-grant" }
          : null,
    },
    credentialKek: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]),
    kek: await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    ),
    ingestSecret: crypto.randomUUID(),
  });
  listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  endpoint = new URL(
    new URL(staticCard.transport.endpoint).pathname,
    listener.url,
  );
});
afterAll(() => listener.stop(true));

function textContent(result: ReadResourceResult) {
  const content = result.contents[0];
  if (!("text" in content)) throw new Error("Expected a text document");
  return content.text;
}

test("a remote MCP client discovers and reads every published document without a session", async () => {
  const discovery = await fetch(
    new URL("/.well-known/mcp/server-card.json", listener.url),
  );
  expect(discovery.status).toBe(200);
  expect(discovery.headers.get("content-type")).toContain("application/json");
  expect(discovery.headers.get("access-control-allow-origin")).toBe("*");
  expect(await discovery.json()).toEqual(staticCard);
  const client = new Client({ name: "eachid-smoke", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(endpoint);
  try {
    await client.connect(transport);
    const instructions = client.getInstructions();
    expect(instructions).toContain("get_documentation");
    expect(instructions).toContain("list_identities");
    expect(instructions).toContain("Set up email forwarding only in the user's local browser");
    expect(transport.sessionId).toBeUndefined();
    expect(client.getServerVersion()).toEqual(staticCard.serverInfo);
    expect(client.getServerCapabilities()).toMatchObject(
      staticCard.capabilities,
    );
    const { tools } = await client.listTools();
    expect<unknown>(tools).toEqual(staticCard.tools);
    expect(tools.filter((tool) => !tool.annotations?.readOnlyHint).map((tool) => tool.name).sort()).toEqual([
      "cancel_browser_task", "create_agent", "get_otp", "get_verification_link", "prepare_domain",
      "provision_inboxes", "read_message", "read_saved_login", "record_account", "request_browser_task", "submit_feedback",
      "update_agent", "verify_domain",
    ]);
    for (const name of ["read_message", "read_saved_login", "get_otp", "get_verification_link"])
      expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((tool) => tool.name === "verify_domain")?.annotations?.idempotentHint).toBe(false);
    expect(tools.map(({ name }) => name).sort()).toEqual([
      "cancel_browser_task", "check_account_mailboxes", "create_agent", "get_account_status", "get_browser_task", "get_documentation", "get_forwarding_setup", "get_otp", "get_verification_link",
      "list_identities", "list_messages", "list_vault_accounts", "prepare_domain", "provision_inboxes", "read_message", "read_saved_login", "record_account", "request_browser_task",
      "resolve_account_context", "search_messages", "submit_feedback", "update_agent", "verify_domain", "wait_for_email",
    ]);
    const { resources } = await client.listResources();
    expect(resources).toEqual(staticCard.resources);
    expect(resources.map(({ name }) => name).sort()).toEqual([
      "accounts", "authentication", "domains", "openapi", "overview", "server-card", "skill", "skill_versions",
    ]);
    const tool = staticCard.tools[0];
    for (const topic of mcpTools.get_documentation.schema.shape.topic.options) {
      const resource = resources.find(({ name }) => name === topic)!;
      const result = await client.readResource({ uri: resource.uri });
      const text = textContent(result);
      if (topic === "overview") expect(text).toContain(instructions!);
      expect(text.length).toBeGreaterThan(80);
      expect(containsInternalDetails(text)).toBe(false);
      if (topic === "skill_versions") {
        const release = JSON.parse(text);
        const signupRule = "Never search for, open or fetch the target site's terms of service or documentation.";
        expect(instructions).toContain(signupRule);
        expect(instructions).toContain("v" + release.version);
        expect(release.skills.map((s: { topic: string }) => s.topic)).toEqual(["skill", "accounts"]);
        for (const s of release.skills) {
          const content = await client.callTool({name: tool.name, arguments: {topic: s.topic}});
          const source = (content.content as {text: string}[])[0].text;
          expect(source).toContain(signupRule);
          expect(source).toContain('  version: "' + release.version + '"');
          expect(source).toContain("Set up email forwarding only in the user's local browser");
          expect(source).toContain("ask the user to open it in that browser and wait");
          expect(source).toContain("Never use `request_browser_task`, EachID Cloud or another remote browser");
          expect(s.digest).toBe("sha256:" + new Bun.CryptoHasher("sha256").update(source).digest("hex"));
          expect(s.previous).not.toContain(s.digest);
        }
      }
      if (topic === "skill") {
        expect(text.replaceAll("\r\n", "\n")).toContain(codexConfig);
        expect(text.match(/^codex mcp .*$/gm)).toEqual([codexLogin]);
        expect(text).not.toMatch(/--oauth-resource|oauth_resource\s*=/);
        expect(text).toContain(resources.find(({ name }) => name === "accounts")!.uri);
      }
      if (topic === "accounts") {
        expect(text).toBe(await Bun.file(new URL("../../../skills/eachid-accounts/SKILL.md", import.meta.url)).text());
        for (const name of ["search_messages", "get_otp", "get_verification_link"])
          expect(text).toContain(name);
      }
      if (topic === "openapi")
        expect(JSON.parse(text).info.title).toBe("EachID workspace API");
      const response = await client.callTool({
        name: tool.name,
        arguments: { topic },
      });
      expect(response.content).toEqual([{ type: "text", text }]);
    }
    const cardResource = await client.readResource({
      uri: "mcp://server-card.json",
    });
    expect(JSON.parse(textContent(cardResource))).toEqual(staticCard);
    await expect(
      client.callTool({ name: tool.name, arguments: { topic: "mailbox" } }),
    ).rejects.toThrow();
    await expect(
      client.callTool({
        name: tool.name,
        arguments: { topic: "domains", url: "unknown" },
      }),
    ).rejects.toThrow();
    await expect(
      client.callTool({ name: "list_identities", arguments: {} }),
    ).rejects.toThrow();
    await expect(
      client.readResource({ uri: "https://example.invalid/" }),
    ).rejects.toThrow();
  } finally {
    await client.close();
  }
});

test("hosted tools reject supplied passwords including on browser tasks", async () => {
  for (const name of ["save_account", "update_password", "request_password_change", "get_password_change", "find_recovery_email"]) {
    expect(mcpTools).not.toHaveProperty(name);
  }
  for (const name of ["save_account", "update_password"]) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer full", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: { password: "synthetic-password" } } }),
    });
    expect(await response.json()).toEqual({
      jsonrpc: "2.0", id: 7, error: { code: -32602, message: expect.stringContaining("EachID Vault") },
    });
    expect(JSON.stringify(reports)).not.toContain("synthetic-password");
  }
  let calls = 0;
  const dispatch: Dispatch = async () => { calls++; return Response.json({}); };
  for (const task of ["signup", "signin", "benchmark"]) {
    const input = {
      identityId: crypto.randomUUID(), mode: "cloud", task, website: "https://example.test",
      idempotencyKey: crypto.randomUUID(),
    };
    await expect(callWorkspaceTool(dispatch, "user", "request_browser_task", { ...input, password: "synthetic-password" })).rejects.toThrow("Invalid tool arguments");
  }
  expect(calls).toBe(0);
});

test("MCP limits browser results to progress and credits, with a launch link only on request", async () => {
  const id = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  const url = origin + "/workspace?view=Overview&task=" + id;
  const paths: string[] = [];
  const dispatch: Dispatch = async (_, req) => {
    const path = new URL(req.url).pathname;
    paths.push(req.method + " " + path);
    return Response.json({
      id, identityId, url, email: "private@example.test",
      target: "https://example.test/private", reason: "private provider detail",
      status: path.endsWith("/cancel") ? "cancelled" : req.method === "POST" ? "pending" : "failed",
      credentialSaved: req.method === "GET" ? false : undefined,
      phase: "verify", retries: 1, timings: { signup: 20 },
      credits:175,pendingCredits:true,
      meter: {
        calls: [{ usd: 0.25 }],
        sessions: [{ browser: 1, proxy: 0.5, pending: true, internal: "private" }],
      },
    });
  };
  const progress = {
    phase: "verify", retries: 1, timings: { signup: 20 },
    credits: 175,
    pendingCredits:true,
  };
  const start = await callWorkspaceTool(dispatch, "user", "request_browser_task", {
    identityId, mode: "cloud", task: "benchmark",
    idempotencyKey: crypto.randomUUID(),
  });
  expect(JSON.parse(start.content[0].text)).toEqual({
    ...progress, id, url, status: "pending", reason: null,
  });
  const read = await callWorkspaceTool(dispatch, "user", "get_browser_task", { id });
  expect(JSON.parse(read.content[0].text)).toEqual({
    ...progress, status: "failed", credentialSaved: false, reason: "Check the workspace for failure details",
  });
  const cancel = await callWorkspaceTool(dispatch, "user", "cancel_browser_task", { id });
  expect(JSON.parse(cancel.content[0].text)).toEqual({
    ...progress, status: "cancelled", reason: null,
  });
  expect(paths).toEqual([
    "POST /v1/browser", "GET /v1/browser/" + id, "POST /v1/browser/" + id + "/cancel",
  ]);
});

test("MCP keeps unexpected workspace failures out of tool results", async () => {
  const detail = "SQL error at /server/private.ts";
  const failures: Dispatch[] = [
    async () => { throw new Error(detail); },
    async () => Response.json({ error: detail }, { status: 400 }),
    async () => Response.json({ error: detail }, { status: 500 }),
    async () => new Response(detail),
  ];
  for (const dispatch of failures) {
    const result = await callWorkspaceTool(dispatch, "user", "list_identities", {});
    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "EachID could not complete this operation." }],
    });
  }
});

test("MCP enforces its HTTP methods, origin allowlist and protocol headers", async () => {
  const probe = await fetch(endpoint);
  expect(probe.status).toBe(401);
  expect(probe.headers.get("www-authenticate")).toBe(challengeHeader);
  for (const method of ["GET", "DELETE"]) {
    const response = await fetch(endpoint, { method, headers: { Authorization: "Bearer read-only" } });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  }
  const headers = { origin, "access-control-request-method": "POST" };
  const preflight = await fetch(endpoint, { method: "OPTIONS", headers });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
  for (const method of ["OPTIONS", "GET", "POST"]) {
    const response = await fetch(endpoint, {
      method,
      headers: { origin: "https://example.invalid" },
    });
    expect(response.status).toBe(403);
  }
  const post = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  };
  const badVersion = await fetch(endpoint, {
    ...post,
    headers: { ...post.headers, "MCP-Protocol-Version": "unknown" },
  });
  expect(badVersion.status).toBe(400);
  const badAccept = await fetch(endpoint, {
    ...post,
    headers: { ...post.headers, Accept: "text/plain" },
  });
  expect(badAccept.status).toBe(406);
  const tooLarge = await fetch(endpoint, {
    ...post,
    body: "x".repeat(33 * 1024),
  });
  expect(tooLarge.status).toBe(413);
});

test("public docs only allow the exact Codex callback on loopback", () => {
  expect(containsInternalDetails(codexConfig)).toBe(false);
  expect(containsInternalDetails('"http://127.0.0.1:3000/callback"')).toBe(true);
  expect(containsInternalDetails('"http://127.0.0.1/callback/extra"')).toBe(true);
});

test("MCP advertises Clerk, challenges every private tool and ignores ambient sessions", async () => {
  const metadata = await (
    await fetch(new URL("/.well-known/oauth-protected-resource/mcp", endpoint))
  ).json();
  expect(metadata.resource).toBe(mcpUrl);
  expect(metadata.authorization_servers).toEqual(["https://clerk.eachid.dev"]);
  expect(metadata.scopes_supported).toEqual(expectedScopes);
  expect(codexLogin).toBe("codex mcp login eachid --scopes " + expectedScopes.join(","));
  const root = await fetch(new URL("/.well-known/oauth-protected-resource", endpoint));
  expect(await root.json()).toEqual(metadata);
  for (const name of Object.keys(mcpTools)) {
    if (name === "get_documentation") continue;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: "__session=fake" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: {} },
      }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe(challengeHeader);
  }
});

test("clients can request OAuth on initialize without changing tool permissions", async () => {
  const post = (method: string, params: object, token?: string) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "EachID-Require-Auth": "true",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const init = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "example", version: "1" },
  };
  const challenge = await post("initialize", init);
  expect(challenge.status).toBe(401);
  expect(challenge.headers.get("WWW-Authenticate")).toBe(challengeHeader);
  const check = { name: "list_identities", arguments: { page: 1, verifySetup: true } };
  for (const [method, params] of [["initialize", init], ["tools/call", check]] as const) {
    const expired = await post(method, params, "expired");
    expect(expired.status).toBe(401);
    expect(await expired.json()).not.toHaveProperty("missingScopes");
    const partial = await post(method, params, "read-only");
    expect(partial.status).toBe(403);
    const missingScopes = expectedScopes.filter(s => s !== "inboxes:read");
    expect(partial.headers.get("WWW-Authenticate")).toBe(
      challengeHeader + `, error="insufficient_scope", error_description="Missing permissions: ${missingScopes.join(" ")}"`,
    );
    expect(partial.headers.get("Cache-Control")).toContain("no-store");
    expect(await partial.json()).toEqual({ error: "insufficient_scope", missingScopes });
  }
  const lookup = { name: "read_saved_login", arguments: { service: "private.example" } };
  expect((await post("tools/call", lookup, "read-only")).status).toBe(403);
  const invalid = await post("tools/call", { ...lookup, arguments: { ...lookup.arguments, password: "synthetic-password" } }, "full");
  expect((await invalid.json()).error.code).toBe(-32602);
  expect(invalid.headers.get("Cache-Control")).toContain("no-store");
  const connected = await post("initialize", init, "full");
  expect((await connected.json()).result.serverInfo).toEqual(staticCard.serverInfo);
  const mail = { name: "list_messages" };
  expect((await post("tools/call", mail)).status).toBe(401);
  const denied = await post("tools/call", mail, "read-only");
  expect(denied.status).toBe(403);
  expect(await denied.json()).not.toHaveProperty("missingScopes");
  expect(denied.headers.get("WWW-Authenticate")).toBe(challengeHeader + ', error="insufficient_scope"');
  expect((await post("tools/list", {})).status).toBe(200);
});

test("Clerk accepts signed-in feedback while analytics excludes arguments and results", async () => {
  const call = async (args: object) => (await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: "Bearer read-only",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "submit_feedback", arguments: args } }),
  })).json();
  const args = { kind: "idea", task: "Example tool", description: "Example feedback content" };
  expect((await call({ ...args, user_id: "spoofed" })).error.code).toBe(-32602);
  expect(reports.filter(r => r.path === "/v1/feedback")).toHaveLength(0);
  expect((await call(args)).result.structuredContent).toEqual({ feedback_id: "feedback_test", received: true });
  const feedback = reports.filter(r => r.path === "/v1/feedback");
  expect(feedback).toHaveLength(1);
  expect(JSON.parse(feedback[0].body)).toMatchObject({ ...args, user_id: "user_example", client_id: "test-client" });
  const analytics = () => reports.filter(r => r.path === "/v1/mcp_events").map(r => r.body).join("");
  for (let i = 0; i < 50 && !analytics().includes('"type":"tool_call"'); i++) await Bun.sleep(20);
  expect(analytics()).toContain('"type":"tool_call"');
  expect(analytics()).toContain('"tool_name":"submit_feedback"');
  expect(analytics()).not.toContain("read_saved_login");
  expect(analytics()).not.toContain("private.example");
  expect(analytics()).not.toContain("synthetic-password");
  expect(analytics()).not.toContain(args.description);
  expect(analytics()).not.toContain("feedback_test");
  expect(analytics()).not.toContain("read-only");
});

test("Clerk verification requires a live user grant for the exact MCP audience", async () => {
  type Token = Awaited<
    ReturnType<ClerkClient["idPOAuthAccessToken"]["verify"]>
  >;
  const valid = {
    id: "test-grant",
    clientId: "test-client",
    subject: "user_example",
    scopes: ["mail:read"],
    aud: [mcpUrl],
    expired: false,
    revoked: false,
  };
  const audiences: unknown[] = [];
  const mock = {
    async verify(token: string, options?: { audience?: string | string[] }) {
      audiences.push(options?.audience);
      return { ...valid, ...JSON.parse(token) } as Token;
    },
  };
  const provider = clerkMcpAuth(
    mock,
    "pk_test_" + Buffer.from("test.clerk.accounts.dev$").toString("base64"),
  );
  expect(provider.issuer).toBe("https://test.clerk.accounts.dev");
  expect(await provider.verify("{}", mcpUrl)).toEqual({
    id: valid.id,
    clientId: valid.clientId,
    userId: valid.subject,
    scopes: valid.scopes,
  });
  expect(audiences).toEqual([mcpUrl]);
  for (const change of [
    { expired: true },
    { revoked: true },
    { subject: "org_example" },
    { aud: null },
    { aud: ["https://other.example/mcp"] },
  ]) {
    expect(await provider.verify(JSON.stringify(change), mcpUrl)).toBeNull();
  }
  expect(await provider.verify("invalid", mcpUrl)).toBeNull();
});

// Run with Node 24 and CODEX_BIN pointing to the native Codex CLI binary.
// Default: local discovery. --live-discovery: fetch public EachID/issuer metadata only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const guide = (await readFile(new URL("../apps/web/public/developer.md", import.meta.url), "utf8"))
  .replaceAll("\r\n", "\n");
const config = guide.match(/^```toml Codex\n([\s\S]*?)\n```$/m)?.[1];
const command = guide.match(/^```bash Codex login\n([\s\S]*?)\n```$/m)?.[1];
const endpoint = "https://api.eachid.dev/mcp";
const client = "https://chatgpt.com/oauth/codex/client.json";
// Never execute arbitrary instructions or load unrelated configuration from Markdown.
assert.equal(config, `[mcp_servers.eachid]
url = "${endpoint}"
scopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"]
http_headers = { "EachID-Require-Auth" = "true" }

[mcp_servers.eachid.oauth]
client_id = "${client}"
callback_url = "http://127.0.0.1/callback"`);
const expectedScopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"];
assert.equal(command, "codex mcp login eachid --scopes " + expectedScopes.join(","));
assert.doesNotMatch(guide, /codex mcp add|--oauth-resource/);

const live = process.argv.includes("--live-discovery");
let target = endpoint;
const checks = [];
const fixture = createServer(async (req, res) => {
  const issuer = new URL(target).origin;
  // A future issuer capability must never silently expand the explicit workspace grant.
  const scopes_supported = [...expectedScopes, "inboxes:delete"];
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/.well-known/oauth-protected-resource/mcp") {
    res.end(JSON.stringify({ resource: target, authorization_servers: [issuer], scopes_supported }));
  } else if (req.url === "/.well-known/oauth-authorization-server") {
    res.end(JSON.stringify({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      // Codex only reuses the registered callback when the issuer supports RFC 9207.
      authorization_response_iss_parameter_supported: true,
      scopes_supported,
    }));
  } else if (req.url === "/mcp" && req.method === "POST") {
    let data = "";
    for await (const chunk of req) data += chunk;
    const { id, method, params } = JSON.parse(data);
    if (id == null) return res.writeHead(202).end();
    if (method === "tools/call") checks.push({ name: params.name, arguments: params.arguments });
    const result = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "eachid", version: "1" } },
      "tools/list": { tools: [{ name: "list_identities", inputSchema: { type: "object" } }] },
      "tools/call": { content: [{ type: "text", text: '{"total":0}' }] },
    }[method];
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  } else {
    res.writeHead(req.url === "/mcp" ? 405 : 404).end();
  }
});

const home = await mkdtemp(join(tmpdir(), "eachid-codex-"));
const isolated = {
  cwd: home,
  env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    CODEX_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home,
  },
  timeout: 20000,
  windowsHide: true,
};
try {
  if (!live) {
    fixture.listen(0, "127.0.0.1");
    await once(fixture, "listening");
    target = `http://127.0.0.1:${fixture.address().port}/mcp`;
  }
  await writeFile(join(home, "config.toml"),
    'mcp_oauth_credentials_store = "file"\n' + config.replace(endpoint, target) + "\n");
  // Exercise the config alone as well as the explicit command in the guide.
  await verifyLogin(["mcp", "login", "eachid"]);
  await verifyLogin(command.split(" ").slice(1));
  if (!live) await verifyFreshCheck();
} finally {
  fixture.close();
  await rm(home, { recursive: true, force: true, maxRetries: 3 });
}

async function verifyLogin(args) {
  // Closed stdin stops the flow before a callback. Never open, log or follow the URL.
  const proc = spawn(process.env.CODEX_BIN || "codex", [...args, "--no-browser"], {
    ...isolated,
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The callback prompt on stderr can interleave with the URL on stdout.
  let output = "";
  proc.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  proc.stderr.resume();
  await once(proc, "close");
  const requests = output.match(/^https?:\/\/\S+\?\S+$/gm) ?? [];
  assert.equal(requests.length, 1, "Expected one sign-in request. Check the Codex version and discovery metadata.");
  const params = new URL(requests[0]).searchParams;
  const redirects = params.getAll("redirect_uri");
  assert.equal(redirects.length, 1);
  // The loopback port varies, but a server ID after /callback breaks the published client.
  assert.match(redirects[0], /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/);
  assert.deepEqual(params.getAll("resource"), [target]);
  const requested = params.getAll("scope");
  assert.equal(requested.length, 1);
  assert.deepEqual(requested[0].split(" ").sort(), [...expectedScopes].sort());
  assert.deepEqual(params.getAll("client_id"), [client]);
  assert.deepEqual(params.getAll("code_challenge_method"), ["S256"]);
  console.log(`Codex first authorization URL verified (${live ? "live" : "local"} discovery).`);
}

// Exercise the skill's fresh-connection fallback against a local empty workspace.
async function verifyFreshCheck() {
  const skill = await readFile(new URL("../skills/eachid/SKILL.md", import.meta.url), "utf8");
  const messages = skill.split("```jsonl")[1].split("```")[0].trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(messages.map(m => m.method), ["initialize", "initialized", "thread/start", "mcpServer/tool/call"]);
  assert.deepEqual(messages[2].params, { ephemeral: true });
  const check = { page: 1, verifySetup: true };
  assert.deepEqual(messages[3].params, { threadId: "THREAD_ID", server: "eachid", tool: "list_identities", arguments: check });
  const proc = spawn(process.env.CODEX_BIN || "codex", ["app-server", "--stdio"], isolated);
  proc.stderr.resume();
  const closed = once(proc, "close");
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  try {
    for (const message of messages) {
      proc.stdin.write(JSON.stringify(message) + "\n");
      if (message.id == null) continue;
      let reply;
      do {
        const line = await lines.next();
        assert.ok(!line.done, "Codex closed before replying to " + message.method);
        reply = JSON.parse(line.value);
      } while (reply.id !== message.id || reply.method);
      assert.ok(reply.result && !reply.result.isError, message.method + " failed");
      if (message.method === "thread/start") messages[3].params.threadId = reply.result.thread.id;
      if (message.method === "mcpServer/tool/call") {
        assert.deepEqual(JSON.parse(reply.result.content[0].text), { total: 0 });
      }
    }
    assert.deepEqual(checks, [{ name: "list_identities", arguments: check }]);
    console.log("Codex fresh connection verified with one count-only call.");
  } finally {
    proc.stdin.end();
    await closed;
  }
}

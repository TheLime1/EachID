import { afterAll, beforeAll, expect, test } from "bun:test";
import { Role, SendMessageRequest } from "@a2a-js/sdk";
import { ClientFactory, DefaultAgentCardResolver } from "@a2a-js/sdk/client";
import { documentationAgentRoutes } from "./documentation-a2a";
import staticCard from "../../web/public/.well-known/agent-card.json";

let listener: Bun.Server<undefined>;
beforeAll(() => {
  listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: documentationAgentRoutes().fetch });
});
afterAll(() => listener.stop(true));

test("the official A2A client discovers the card and receives a direct documentation reply", async () => {
  const card = await new DefaultAgentCardResolver().resolve(listener.url.origin);
  const declared = card.supportedInterfaces[0];
  expect(declared.url).toBe(staticCard.supportedInterfaces[0].url);
  expect(declared.protocolVersion).toBe("1.0");
  // Preserve the discovered path and binding while directing the test to the loopback listener.
  declared.url = new URL(new URL(declared.url).pathname, listener.url).href;
  const client = await new ClientFactory().createFromAgentCard(card);
  for (const [question, answer] of [
    ["How do I verify a domain?", "# Verify a domain"],
    ["How do I authenticate?", "https://eachid.dev/auth.md"],
    ["How do I connect Codex via MCP?", "codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save,vault:read"],
    ["OAuth failed with invalid_target", "oauth_resource"],
    ["The redirect_uri parameter does not match", "codex --version"],
    ["MCP OAuth scopes", "https://eachid.dev/docs#codex-setup"],
    ["Show me the OpenAPI specification.", '"openapi":"3.1.0"'],
    ["How do I create an account on a website?", "name: eachid-accounts"],
    ["How do I connect my existing account?", "name: eachid-accounts"],
    ["How do I verify a signup?", "get_verification_link"],
    ["Should Codex use Local or Cloud?", "Default to Local"],
    ["How do I request a Cloud sign-in?", "Use the local browser for website signups and sign-ins"],
    ["What can I run in EachID Cloud?", "EachID Cloud runs login benchmarks only"],
    ["Overview", "# EachID developer guide"],
    ["How do I create an agent with an inbox?", "POST /v1/agents"],
    ["What is the weather?", "Available EachID documentation topics"],
  ]) {
    const request = SendMessageRequest.fromJSON({
      message: { messageId: crypto.randomUUID(), contextId: "docs-test", role: "ROLE_USER", parts: [{ text: question }] },
    });
    const response = await client.sendMessage(request);
    if (!("messageId" in response)) throw new Error("Expected a direct message");
    expect(response.role).toBe(Role.ROLE_AGENT);
    expect(response.contextId).toBe("docs-test");
    const content = response.parts[0].content;
    if (content?.$case !== "text") throw new Error("Expected a text part");
    expect(content.value).toContain(answer);
  }
});

test("A2A rejects unadvertised operations, remote file parts, callbacks and unsupported versions", async () => {
  const msg = { messageId: "test", role: "ROLE_USER", parts: [{ text: "overview" }] };
  const post = async (method: string, params: object, version = "1.0") => {
    const res = await fetch(new URL("/a2a", listener.url), {
      method: "POST", headers: { "Content-Type": "application/json", "A2A-Version": version },
      body: JSON.stringify({ jsonrpc: "2.0", id: 42, method, params }),
    });
    expect(res.headers.get("content-type")).toContain("application/json");
    const reply = await res.json() as { id: number; error?: { code: number }; result?: unknown };
    expect(reply.id).toBe(42);
    return reply;
  };
  expect((await post("SendMessage", { message: msg }, "")).error?.code).toBe(-32009);
  expect((await post("SendMessage", { message: msg }, "1.0.1")).result).toBeDefined();
  expect((await post("SendStreamingMessage", { message: msg })).error?.code).toBe(-32004);
  expect((await post("GetTask", { id: "absent" })).error?.code).toBe(-32001);
  expect((await post("UnknownMethod", {})).error?.code).toBe(-32601);
  expect((await post("SendMessage", { message: { ...msg, parts: [{ url: "https://example.invalid/file" }] } })).error?.code).toBe(-32005);
  expect((await post("SendMessage", { message: msg, configuration: { taskPushNotificationConfig: { url: "https://example.invalid/callback" } } })).error?.code).toBe(-32003);
  expect((await post("SendMessage", { message: msg, configuration: { acceptedOutputModes: ["image/png"] } })).error?.code).toBe(-32005);
});

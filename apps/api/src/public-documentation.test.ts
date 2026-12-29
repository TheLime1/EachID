import { expect, test } from "bun:test";
import spec from "../../web/public/openapi.json";

test("OpenAPI advertises only supported customer operations", () => {
  expect(spec.servers.map(({ url }) => url)).toEqual(["https://api.eachid.dev"]);
  expect(Object.keys(spec.components.securitySchemes).sort()).toEqual([
    "agentClientBasic", "agentProfile", "vaultKey", "workspaceSession",
  ]);
  const operations = Object.fromEntries(
    Object.entries(spec.paths).map(([path, item]) => [
      path,
      Object.keys(item).filter((key) => key !== "parameters").sort().join(" "),
    ]),
  );
  expect(operations).toEqual({
    "/oauth/register": "post",
    "/oauth/token": "post",
    "/v1/agent-profile": "delete get",
    "/v1/agents": "post",
    "/v1/inbox-prefix": "get",
    "/v1/forwarding": "get",
    "/v1/forwarding/enable": "post",
    "/v1/forwarding/test": "post",
    "/v1/forwarding/sources": "delete post",
    "/v1/inboxes/provision": "post",
    "/v1/inboxes/preferences": "get patch",
    "/v1/browser": "get post",
    "/v1/browser/cloud": "get",
    "/v1/browser/notifications": "get",
    "/v1/browser/key": "delete get post",
    "/v1/browser/usage": "get",
    "/v1/browser/{id}": "get",
    "/v1/browser/{id}/cancel": "post",
    "/v1/domains": "get post",
    "/v1/domains/{id}": "delete",
    "/v1/domains/{id}/connect": "post",
    "/v1/domains/{id}/setup": "get",
    "/v1/domains/{id}/verify": "post",
    "/v1/identities": "get post",
    "/v1/identities/{id}": "patch",
    "/v1/history": "get",
    "/v1/inventory": "get post",
    "/v1/inventory/{id}": "delete patch",
    "/v1/webhooks/{id}/test": "post",
    "/v1/webhooks": "get post",
    "/v1/webhooks/{id}": "delete",
    "/v1/messages": "get",
    "/v1/messages/read-all":"post",
    "/v1/messages/wait":"post",
    "/v1/messages/{id}": "delete get",
    "/v1/vault": "get post",
    "/v1/vault/reveal": "post",
    "/v1/vault/export": "post",
    "/v1/vault/{id}": "delete get",
    "/v1/vault/{id}/password": "patch",
  });
  for (const [, ref] of JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g)) {
    expect(ref).toStartWith("#/components/");
    expect(spec).toHaveProperty(ref.slice(2).split("/"));
  }
});

test("OpenAPI distinguishes login metadata from authorized password operations", () => {
  const { NewAccount, VaultEntry, VaultLogin, VaultValue } = spec.components.schemas;
  const patch = spec.paths["/v1/vault/{id}/password"].patch.requestBody.content["application/json"].schema;
  expect(VaultEntry.properties).not.toHaveProperty("password");
  for (const schema of [NewAccount, VaultLogin, VaultValue, patch]) {
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties).not.toHaveProperty("sealed");
    expect(schema.properties.password.maxLength).toBe(8192);
  }
  expect(NewAccount.required).toEqual(["service", "identityId", "password"]);
  expect(NewAccount.anyOf).toEqual([{ required: ["username"] }, { required: ["loginEmail"] }]);
  expect(VaultLogin.required).toContain("password");
  expect(VaultValue.oneOf.map(entry => entry.required)).toEqual([["username", "password"], ["value"]]);
  expect(patch.required).toEqual(["reason", "revision", "password"]);
  expect(spec.paths["/v1/vault/export"].post.responses[200].content["application/json"].schema)
    .toEqual({ type: "array", items: { $ref: "#/components/schemas/VaultValue" } });
});

test("OpenAPI protects permanent inboxes and documents the signed webhook envelope", () => {
  const schemas = spec.components.schemas;
  expect(schemas.IdentityUpdate.properties).not.toHaveProperty("email");
  expect(schemas.IdentityUpdate.additionalProperties).toBe(false);
  expect(schemas.Domain.required).toContain("nextCheckAt");
  expect(spec.paths["/v1/domains/{id}"].delete.requestBody.content["application/json"].schema.required)
    .toEqual(["confirmDomain"]);
  expect(schemas.BrowserRun.required).toContain("credentialSaved");
  expect(spec.webhooks.messageReceived.post.parameters.map(p => p.name))
    .toEqual(["EachID-Timestamp", "EachID-Signature"]);
  expect(schemas.MailEvent.required).toEqual(["id", "type", "identityId", "messageId", "receivedAt"]);
  expect(schemas.Webhook.properties).not.toHaveProperty("secret");
});

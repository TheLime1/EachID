import { expect, test } from "bun:test";
import spec from "../../web/public/openapi.json";

test("OpenAPI advertises only supported customer operations", () => {
  expect(spec.servers.map(({ url }) => url)).toEqual(["https://api.eachid.dev"]);
  expect(Object.keys(spec.components.securitySchemes).sort()).toEqual([
    "agentClientBasic", "agentProfile", "workspaceSession",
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
    "/v1/forwarding/sources": "delete post",
    "/v1/forwarding/outlook/start": "post",
    "/v1/forwarding/outlook/finish": "post",
    "/v1/inboxes/provision": "post",
    "/v1/inboxes/preferences": "get patch",
    "/v1/browser": "get post",
    "/v1/browser/{id}": "get",
    "/v1/browser/{id}/cancel": "post",
    "/v1/domains": "get post",
    "/v1/domains/{id}": "delete",
    "/v1/domains/{id}/connect": "post",
    "/v1/domains/{id}/setup": "get",
    "/v1/domains/{id}/verify": "post",
    "/v1/identities": "get post",
    "/v1/identities/{id}": "delete patch",
    "/v1/messages": "get",
    "/v1/messages/{id}": "delete get",
    "/v1/vault": "get post",
    "/v1/vault/export": "post",
    "/v1/vault/{id}": "delete get",
  });
  for (const [, ref] of JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g)) {
    expect(ref).toStartWith("#/components/");
    expect(spec).toHaveProperty(ref.slice(2).split("/"));
  }
});

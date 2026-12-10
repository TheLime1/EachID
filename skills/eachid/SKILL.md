---
name: eachid
description: Discover EachID, manage an independent agent profile, connect a developer's domain, or find their agent inboxes.
---

# EachID

## Find documentation

Connect an MCP client to `https://api.eachid.dev/mcp` over Streamable HTTP. Call `get_documentation` with a topic of `overview`, `authentication`, `domains`, or `openapi`. No account is required. You can also search the public guides at `https://eachid.dev/.well-known/search?q={query}`.

## Register an independent agent

1. Read [agent authentication](https://eachid.dev/auth.md) and the [issuer metadata](https://api.eachid.dev/.well-known/oauth-authorization-server). Reuse a client you previously registered for this task.
2. To create a profile, send `POST /oauth/register` to the issuer with a JSON `client_name`. Store the returned client ID and secret in your credential store.
3. Request an access token from `POST /oauth/token` using HTTP Basic client authentication and form field `grant_type=client_credentials`. Use the access token as a bearer credential on `GET /v1/agent-profile`. Use its `expires_in` value to determine when to renew it.
4. If the operator requests account closure, send `DELETE /v1/agent-profile` with the bearer token and remove the retired credentials from storage.

## Connect a customer's domain

Use the authenticated workspace MCP tool `prepare_domain` with the exact hostname. It returns the existing or newly created claim, authoritative provider, and TXT record. An agent with authorized DNS access can append that record and call `verify_domain` with the returned ID. Otherwise, give the customer the provider settings link, relative host and value, then verify after the change propagates. Keep existing records and leave the ownership TXT published.

For REST clients, send `POST /v1/domains` with `{"name":"example.com"}`, read `GET /v1/domains/{id}/setup`, and call `POST /v1/domains/{id}/verify`. When setup returns `automatic: true`, request a hosted consent link from `POST /v1/domains/{id}/connect`. After ownership verification, create the specific inbox and forward that address at the customer's mail provider to the returned `forwardingAddress`. Confirm delivery with a test message.

## Create and find a developer's agents

After developer sign-in, open **Agents** and choose **Create agent**, or send `POST /v1/agents` with the developer's Clerk session, a JSON `name`, and a UUID `Idempotency-Key` for retries. EachID returns the agent's ID and generated inbox address.

Use the read-only `list_identities` workspace MCP tool, or run `bun packages/cli/index.ts identities --json` from the checkout. Supply a short-lived Clerk session token for the developer through the process environment variable `EACHID_TOKEN`. The default API is the hosted Railway service. Use `EACHID_API_URL` to select a trusted development server. When the token expires, obtain a fresh session token. Never include it in prompts or command arguments.

Return the selected identity's email address and its `inboxUrl` to the user. The URL opens that inbox in their signed-in workspace. Mail can come from any sender. For a third-party account confirmation, the account holder reads the message there and completes the confirmation on the originating site.

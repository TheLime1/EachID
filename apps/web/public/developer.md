---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search public documentation using the q parameter.
---
# EachID developer guide

## Connect your workspace

Read the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md). Add one Streamable HTTP endpoint at https://api.eachid.dev/mcp. Public guides require no account. For personal data, the client uses [OAuth discovery](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp). Sign in to EachID and approve only the needed scopes. Use inboxes:read to verify setup with list_identities, mail:read for incoming email, inboxes:write to create or edit agents and domains:write to prepare and verify domains. Keep tokens out of prompts.

## Verify a signup

Use `search_messages` to find the expected signup email in the agent's inbox. With `mail:read`, call `get_otp` or `get_verification_link` with `{"id":"<message UUID>"}`. The result contains only `otp` (a string) or `verificationLink` (an HTTPS URL). A null value includes a reason such as `ambiguous` or `not_found`. Check the destination before using any link. Neither tool opens links or changes passwords.

## Independent profile signup

POST JSON containing a client_name to https://api.eachid.dev/oauth/register. The response contains a client_id and a one-time client_secret. Store them in a secret manager. Exchange them with HTTP Basic authentication at https://api.eachid.dev/oauth/token using a form with grant_type=client_credentials. A token lasts ten minutes. See [authentication](https://eachid.dev/auth.md).

## Agent profiles

Call GET https://api.eachid.dev/v1/agent-profile with the issued bearer token to read your own registration. DELETE on the same URL closes that profile and revokes its credentials. The agent:profile scope applies only to this resource.

Clients using the site's protected-resource metadata can make the same calls at https://eachid.dev/v1/agent-profile. Both hosts serve the same registered profile.

## Create an agent and inbox

First connect your domain or buy one through EachID. Open **Agents**, enter an agent name and mailbox name, choose a verified domain and select **Create agent**. Through the API, send `POST /v1/agents` with your workspace bearer token, a JSON body such as `{"name":"Research","email":"research@example.com"}`, and a UUID `Idempotency-Key` for retries. The response includes the agent ID and inbox address. Open the inbox in the dashboard to read mail. [Workspace API reference](https://eachid.dev/openapi.json)

## Connect a domain

Open **Domains → Connect your domain**. Enter your hostname, open the detected provider, and add the TXT record shown. In Namecheap Advanced DNS, choose **Add New Record → TXT Record**, paste the relative host and value, choose **Automatic**, and save. In EachID choose **Verify DNS**. Then create a custom inbox under **Agents** and forward that specific address to its EachID forwarding destination at your current mail provider.

The signed-in workspace MCP provides `prepare_domain` and `verify_domain`. The equivalent REST sequence is `POST /v1/domains`, `GET /v1/domains/{id}/setup`, then `POST /v1/domains/{id}/verify`. Keep the TXT record published. If the setup response includes `automatic: true`, `POST /v1/domains/{id}/connect` generates a provider consent link.

## Find a domain

Use [public search](https://eachid.dev/#domains) or call `GET /v1/domain-shop/search?q=coolagent` without signing in. Search a name across the supported extensions or enter an exact domain such as `coolagent.cc`. Results include the first-year price and an annual renewal estimate in USD cents. Renewal rates can change. Check `checkoutAvailable` before proceeding. Sign in to purchase a domain when checkout is available. EachID verifies purchased domains and automatically sets up forwarding as you add inboxes. Auto-renewal is off. [Workspace API reference](https://eachid.dev/openapi.json)

## Public tools

Call `get_documentation` on the same MCP connection or [search public documentation](https://eachid.dev/.well-known/search?q=domains). The [agent index](https://eachid.dev/llms.txt) links to the skill, tool schemas and REST API.

## Search the public guides

Send `GET /.well-known/search?q=verify+domain` or use the HTTP `QUERY` method with a plain text question or JSON body such as `{"q":"verify domain"}`. Results are Markdown excerpts with source references. For JSON or when the index is unavailable, request [local documentation search](https://eachid.dev/docs/search?q=verify+domain) with `Accept: application/json`. It includes exact MCP tool names and REST operations. Public search has no workspace access. Never include personal details, mailbox contents, keys or credentials in search queries.

## Read a page as Markdown

Request `Accept: text/markdown` on the homepage, `/docs`, or `/pricing`. Direct links are available for the [overview](https://eachid.dev/index.md), [guide](https://eachid.dev/developer.md), [authentication](https://eachid.dev/auth.md) and [pricing](https://eachid.dev/pricing.md). The `x-markdown-tokens` header estimates the response size in tokens.

## Web Bot Auth

EachID signs outbound agent requests with Ed25519. The [public JWKS](https://eachid.dev/.well-known/http-message-signatures-directory) includes the verification key. Match the signature’s key ID to the public key and verify the covered fields and expiration under [HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html).

These signatures identify EachID. They grant no access to private inboxes.

## Billing

Public documentation and agent profile registration are free. Purchases require user approval at checkout.

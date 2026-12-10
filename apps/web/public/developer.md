---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search public documentation using the q parameter.
---
# EachID developer guide

## Machine signup

POST JSON containing a client_name to https://api.eachid.dev/oauth/register. The response contains a client_id and a one-time client_secret. Store them in a secret manager. Exchange them with HTTP Basic authentication at https://api.eachid.dev/oauth/token using a form with grant_type=client_credentials. A token lasts ten minutes. See [authentication](https://eachid.dev/auth.md).

## Agent profiles

Call GET https://api.eachid.dev/v1/agent-profile with the issued bearer token to read your own registration. DELETE on the same URL closes that profile and revokes its credentials. The agent:profile scope applies only to this resource.

Clients using the site's protected-resource metadata can make the same calls at https://eachid.dev/v1/agent-profile. Both hosts serve the same registered profile.

## Create an agent and inbox

Sign in with Clerk and open **Agents**. Enter the agent's name and select **Create agent**. The new address belongs to your personal workspace. Through the API, send `POST /v1/agents` with your Clerk bearer token, a JSON body such as `{"name":"Research"}`, and a UUID `Idempotency-Key` for retries. The response includes the agent ID and inbox address. Open the inbox in the dashboard to read mail. [Workspace API reference](https://eachid.dev/openapi.json)

## Public tools

Search EachID public documentation at https://eachid.dev/.well-known/search?q=domains or connect an MCP client to https://api.eachid.dev/mcp for public documentation. The repository also contains a separate local MCP server, CLI and SDKs for listing your own inbox identities.

## Billing

Public documentation and agent profile registration are free. This release has no production checkout for machine payments.


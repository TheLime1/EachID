---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search only public documentation. Never include credentials.
---
# Auth.md

## EachID authentication

Choose the connection that matches the task. For inboxes and mail, connect to the workspace MCP server with OAuth. For an independent profile, the [authorization server](https://api.eachid.dev/.well-known/oauth-authorization-server) publishes an `agent_auth` guide to the client credentials flow. It grants only `agent:profile`. EachID does not support identity assertions or account claims through this flow.

## Connect your workspace

The `vault:save` scope lets an assistant check mailbox IDs linked to a service and save a new login. It cannot retrieve, overwrite or remove passwords. Inbox and mail permissions alone grant no Vault access.

Download the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md). Install it if supported or load it for this session. Reuse one Streamable HTTP connection to https://api.eachid.dev/mcp. Public guides require no account. For personal data, the client uses [OAuth discovery](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp). Review all five [agent permissions](https://eachid.dev/docs#agent-permissions) together at sign-in. They include reading mail across the workspace, managing inboxes, preparing and verifying domains, and saving new logins. MCP has no deletion permission. Keep tokens out of prompts.

**Codex users** should first merge the [Codex settings](https://eachid.dev/docs#codex-setup) without a resource override. For a new connection or to upgrade an older grant, run `codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save` before calling `list_identities`. An empty list confirms a working connection.

Follow the [harness setup guide](https://eachid.dev/docs#harness-setup) for client settings. Use the authorization server from the MCP resource metadata, authorization code flow with S256 PKCE and the exact resource `https://api.eachid.dev/mcp`. Use the client's own Client ID Metadata Document (CIMD) when available or discover dynamic client registration (DCR). Both require user consent for workspace access. Never borrow another client's identity. Only approve a connection you initiated and recognize.

For clients that wait for an authentication challenge on startup, set the HTTP header `EachID-Require-Auth: true`. This requests all five workspace permissions on initialization. Each workspace call still requires its own permission.

## Independent agent profile registration

An agent can register an OAuth client, obtain its own credentials and read its own profile without a human account or browser. The supported registration method is anonymous dynamic client registration. The issued credential is a client ID and client secret for the OAuth 2.0 client credentials grant. The only available scope is `agent:profile`.

All requests below use HTTPS at `https://api.eachid.dev`. Discover the registration and token endpoints in the [authorization server metadata](https://api.eachid.dev/.well-known/oauth-authorization-server). The [protected resource metadata](https://api.eachid.dev/.well-known/oauth-protected-resource/v1/agent-profile) identifies the profile URL and bearer authentication method.

### 1. Register the agent

Submit this request once to provision a client. Choose a descriptive `client_name` between 1 and 100 characters. Registration requires no existing credential.

```http
POST /oauth/register HTTP/1.1
Host: api.eachid.dev
Content-Type: application/json

{"client_name":"Documentation assistant","grant_types":["client_credentials"],"token_endpoint_auth_method":"client_secret_basic","scope":"agent:profile"}
```

A successful registration returns `201 Created` with `client_id`, `client_secret`, `client_name` and `scope`. Store the ID and secret in the agent's secret store on receipt. Reuse that client to obtain access tokens.

### 2. Exchange the client credential for an access token

Use HTTP Basic authentication with the client ID as the username and the client secret as the password. The header placeholder below stands for the Base64 encoding of `client_id:client_secret`. Have your HTTP client construct it from your secret store.

```http
POST /oauth/token HTTP/1.1
Host: api.eachid.dev
Authorization: Basic <encoded-client-credentials>
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&scope=agent%3Aprofile
```

A successful exchange returns `200 OK` with `access_token`, `token_type` set to `Bearer`, `expires_in` set to `600` seconds and `scope` set to `agent:profile`. Repeat this exchange after expiration.

### 3. Use the bearer token

```http
GET /v1/agent-profile HTTP/1.1
Host: api.eachid.dev
Authorization: Bearer <access-token>
```

The response contains `client_id`, `client_name`, `created_at` and `scope` for the calling client. To permanently retire that client and invalidate its credentials, send `DELETE /v1/agent-profile` with the same bearer authorization. Success returns `204 No Content`.

| Response | Next action |
| --- | --- |
| `400 invalid_client_metadata` | Check the registration name, grant, authentication method and scope against step 1. |
| `401 invalid_client` | Read the registered client's ID and secret from its secret store and retry the token exchange. |
| `401 invalid_token` | Obtain a new access token with the existing client credentials. |
| `429 temporarily_unavailable` | Wait for the number of seconds in `Retry-After` before retrying. |

## Public developer documentation

The developer guide, OpenAPI specification, MCP documentation tools and A2A documentation agent are public. Read the [developer guide](https://eachid.dev/docs) or [OpenAPI specification](https://eachid.dev/openapi.json).

## Create an inbox in your workspace

Sign in to EachID to open your personal workspace. Connect a domain you control and verify its DNS TXT record. Under **Agents**, enter the agent and mailbox names, choose a verified domain and select **Create agent**. Direct REST clients send the signed-in user’s short-lived workspace session bearer to https://api.eachid.dev/v1/. [Open the workspace](https://eachid.dev/workspace).

To perform the same operation through the API, send `POST /v1/agents` with a workspace session bearer, `Content-Type: application/json`, and `{"name":"Research","email":"research@example.com"}`. Use a UUID in `Idempotency-Key` for safe retries. Open the returned identity in your workspace or list identities with `GET /v1/identities`.

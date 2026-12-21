---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search only public documentation. Never include credentials.
---
# Auth.md

## EachID authentication

Public documentation is available without an account. Choose the credential that matches your task.

| Task | Credential |
| --- | --- |
| Connect an assistant to your workspace | OAuth authorization through your MCP client |
| Use the Vault from a script | An expiring API key from [API & Webhooks](https://eachid.dev/workspace?view=API) with the required read or save permissions |
| Call the workspace REST API | A short-lived session token from [EachID](https://eachid.dev/workspace) |
| Read or close an independent agent profile | Client credentials with the `agent:profile` scope |

## Connect your workspace

Follow [Codex setup](https://eachid.dev/docs#codex-setup) or the [client setup guide](https://eachid.dev/docs#harness-setup). The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) guides an assistant through the same process.

Review the client name and [six permissions](https://eachid.dev/docs#agent-permissions) in one browser consent screen. These cover listing and managing inboxes, reading all workspace mail, setting up domains, tracking accounts and reading saved passwords.

**Only approve a client you trust with your passwords.** With `vault:read`, the hosted `read_saved_login` tool returns one username and password for an exact service at a time. The client can make repeated requests for any saved login linked to a mailbox. Tool history may retain the results.

Ask the assistant to call `list_identities` with `verifySetup: true` to verify all six permissions and report only the count. This check reads no passwords or mail. Zero confirms access to an empty workspace. See [sign-in help](https://eachid.dev/docs#sign-in-help) for connection issues.

### Implement an MCP client

Use Streamable HTTP at `https://api.eachid.dev/mcp`. Discover the issuer through the [protected resource metadata](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp). Use your client’s own metadata document or dynamic registration, then request an authorization code with S256 PKCE and the discovered resource. Keep credentials private.

Clients that start OAuth during initialization can send `EachID-Require-Auth: true`. Each tool requires its corresponding permission.

## Independent agent profile registration

Use the client credentials grant for an agent that manages only its own profile. Discover the [registration and token endpoints](https://api.eachid.dev/.well-known/oauth-authorization-server) and [profile resource](https://api.eachid.dev/.well-known/oauth-protected-resource/v1/agent-profile). This flow runs without a human account or browser and grants no workspace access.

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

Read the [developer guide](https://eachid.dev/docs) or [OpenAPI specification](https://eachid.dev/openapi.json), or ask the public MCP and A2A documentation tools.

## Create an inbox in your workspace

Use your assigned prefix on eachid.email, or verify [your own domain](https://eachid.dev/docs#verify-a-domain). Under **Agents**, enter the agent and mailbox names, choose a domain and select **Create agent**. Direct REST clients send the signed-in user’s short-lived workspace session bearer to https://api.eachid.dev/v1/. [Open the workspace](https://eachid.dev/workspace).

To perform the same operation through the API, send `POST /v1/agents` with a workspace session bearer, `Content-Type: application/json`, and `{"name":"Research","email":"research@example.com"}`. Use a UUID in `Idempotency-Key` for safe retries. Open the returned identity in your workspace or list identities with `GET /v1/identities`.

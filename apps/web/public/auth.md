# auth.md

## EachID agent registration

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

## Create an inbox from your developer account

Sign in with Clerk to open your personal workspace. Under **Agents**, enter a name and select **Create agent**. EachID assigns its inbox automatically. To authorize a CLI or SDK, choose **Copy CLI session token** and set `EACHID_TOKEN` in the local process environment. Supply this short-lived token in the `Authorization: Bearer` header on requests to `https://api.eachid.dev/v1/`. After expiration, obtain a fresh token in the workspace. Keep credentials in the secret store or process environment. [Open the workspace](https://eachid.dev/workspace).

To perform the same operation through the API, send `POST /v1/agents` with a Clerk session bearer, `Content-Type: application/json`, and `{"name":"Research"}`. Use a UUID in `Idempotency-Key` for safe retries. Open the returned identity in your workspace or list identities with `GET /v1/identities`.

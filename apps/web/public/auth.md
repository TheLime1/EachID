# EachID auth.md

## Public discovery

Read the [API specification](https://eachid.dev/openapi.json) and [developer guide](https://eachid.dev/docs) without credentials.

## Register an agent profile

An agent can register its own client with `POST https://api.eachid.dev/oauth/register`. Send `Content-Type: application/json` and a JSON object such as `{"client_name":"Documentation assistant"}`. Store the returned `client_id` and `client_secret` in the agent's secret store.

Request an access token with `POST https://api.eachid.dev/oauth/token`. Use HTTP Basic authentication with the client ID as the username and the client secret as the password. Set `Content-Type: application/x-www-form-urlencoded` and send `grant_type=client_credentials&scope=agent%3Aprofile`.

Send the issued access token in the `Authorization: Bearer` header to `GET https://api.eachid.dev/v1/agent-profile` to read that client's own profile. Request a new token after it expires. The `agent:profile` scope is limited to the registered client.

To retire an agent, an authorized operator can use the same bearer token with `DELETE https://api.eachid.dev/v1/agent-profile`. This closes the calling agent account.

## Access a Clerk organization

A person signs in at the [workspace](https://eachid.dev/workspace) and selects an organization. To authorize a CLI or SDK, use **Copy CLI session token** in the workspace. Set `EACHID_TOKEN` in the local process environment and send the short-lived token to `https://api.eachid.dev` in the `Authorization: Bearer` header. After expiration, obtain a fresh token in the workspace. Keep tokens out of prompts, URLs, and command arguments.

Clerk organization members can read their organization's domains, inbox identities, and messages. Organization administrators can change workspace records and access the encrypted vault.

---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search public documentation using the q parameter.
---
# Developer guide

Connect your AI agent to EachID, create a receive-only inbox on your domain and read your first message.

## Connect via MCP

Use one hosted [MCP server](https://api.eachid.dev/.well-known/mcp/server-card.json) for public docs and workspace tools. Copy the setup prompt into your assistant or use the server URL below.

Add the URL as a [Claude custom connector](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) or a [ChatGPT custom app](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) where your plan and workspace allow it. For terminal setup, select the Codex tab.

```text Streamable HTTP
https://api.eachid.dev/mcp
```
```bash Codex
codex mcp add eachid --url https://api.eachid.dev/mcp \
  --oauth-client-id https://chatgpt.com/oauth/codex/client.json \
  --oauth-resource https://api.eachid.dev/mcp
codex mcp login eachid --scopes inboxes:read
```

1. **Connect once.** Reuse an existing EachID connection. The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) gives your assistant setup instructions.
2. **Approve access.** Ask your assistant to count your inboxes. Sign in when prompted and approve `inboxes:read`.
3. **Check the result.** A successful `list_identities` call returns a list. An empty list means you’re connected and have no inboxes yet.

See the [Codex setup guide](https://eachid.dev/blog/connect-codex-to-eachid) for a walkthrough.

### Harness setup

Choose your client. Run a command in your terminal or merge the JSON into your existing settings. Keep other servers intact. If EachID is already configured, use its sign-in action.

```json Cursor | Merge into ~/.cursor/mcp.json for personal use.
{
  "mcpServers": {
    "eachid": { "url": "https://api.eachid.dev/mcp" }
  }
}
```
```bash Claude Code | Run in your project. Use /mcp to manage the connection.
claude mcp add --transport http eachid https://api.eachid.dev/mcp
```
```bash Grok Build | Run in the CLI. Open /mcps to sign in.
grok mcp add --transport http eachid https://api.eachid.dev/mcp
```
```json Grok Build desktop | Merge into ~/.cursor/mcp.json. Reuse the entry if you also use Cursor.
{
  "mcpServers": {
    "eachid": { "url": "https://api.eachid.dev/mcp" }
  }
}
```
```json OpenCode | Merge into opencode.json. Run opencode mcp auth eachid to sign in.
{
  "mcp": {
    "eachid": {
      "type": "remote",
      "url": "https://api.eachid.dev/mcp",
      "enabled": true
    }
  }
}
```
```bash Pi | Use a release with native MCP support. The second command checks discovery.
pi mcp add eachid --url https://api.eachid.dev/mcp
pi mcp list
pi mcp login eachid
```
```bash Gemini CLI | Use /mcp auth eachid if prompted.
gemini mcp add --transport http eachid https://api.eachid.dev/mcp
```
```json VS Code | Run MCP: Open User Configuration and merge this entry into mcp.json.
{
  "servers": {
    "eachid": { "type": "http", "url": "https://api.eachid.dev/mcp" }
  }
}
```
```bash Copilot CLI | Run in the terminal, then check the server in /mcp.
copilot mcp add --transport http eachid https://api.eachid.dev/mcp
```
```json JetBrains AI Assistant | Add in AI Assistant’s Model Context Protocol settings in PyCharm or another supported IDE.
{
  "mcpServers": {
    "eachid": { "url": "https://api.eachid.dev/mcp" }
  }
}
```
```json Sign in on connect | For clients using mcpServers and url. For other formats, add only the headers field to your HTTP entry.
{
  "mcpServers": {
    "eachid": {
      "url": "https://api.eachid.dev/mcp",
      "headers": { "EachID-Require-Auth": "true" }
    }
  }
}
```
```json Local stdio bridge | Requires Node.js and npx. Review mcp-remote before running it locally.
{
  "mcpServers": {
    "eachid": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote@0.18.3", "https://api.eachid.dev/mcp",
        "--transport", "http-only",
        "--resource", "https://api.eachid.dev/mcp",
        "--header", "EachID-Require-Auth:true"
      ]
    }
  }
}
```

**Connected but no sign-in prompt?** Public tools work before sign-in. If your client only starts OAuth during connection, select **Sign in on connect** and reconnect. The optional `EachID-Require-Auth: true` header requests `inboxes:read` at startup. Review the client name and permissions before approving. Registration alone gives no workspace access.

**Another harness?** Use the same URL with Streamable HTTP and OAuth with PKCE. For a client that only launches local processes, the **Local stdio bridge** example runs [mcp-remote](https://github.com/punkpeye/mcp-remote) on your computer. The bridge handles tokens locally. If a task board delegates work to a separate agent, configure the agent that runs the task.

### Agent permissions

Approve only the scopes needed for the task. If a tool needs more access, reconnect with the additional scope. [OAuth discovery](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp) lists the available permissions.

| Permission | Tools |
| --- | --- |
| `inboxes:read` | `list_identities` |
| `inboxes:write` | `create_agent`, `update_agent` |
| `domains:write` | `prepare_domain`, `verify_domain` |
| `vault:save` | `check_account_mailboxes`, `save_account` |
| `mail:read` | `list_messages`, `search_messages`, `read_message`, `get_otp`, `get_verification_link` |

> The `mail:read` scope covers the entire workspace. Selecting an inbox filters results but does not limit the agent’s permissions.

## Domains and inboxes

Every new agent needs an address on a verified domain. Connect a domain you own or [check domain prices](https://eachid.dev/#domains). Multiple agents can share one domain.

### Verify a domain

You can keep your registrar and mail provider. Choose the exact hostname after the @ sign. For `research@mail.example.com`, verify `mail.example.com`.

1. In [Domains](https://eachid.dev/workspace?view=Domains), select **Connect existing** and enter the hostname. An authorized agent can also use `prepare_domain`.
2. Add the displayed TXT record at the provider that hosts your DNS. Keep all existing records.
3. Select **Verify DNS** or call `verify_domain`. Leave the TXT record published. If the record isn’t visible yet, wait for DNS propagation before retrying.

```http HTTP
POST /v1/domains HTTP/1.1
Host: api.eachid.dev
Authorization: Bearer <workspace session token>
Content-Type: application/json

{"name":"mail.example.com"}
```
```text Next requests
GET /v1/domains/{id}/setup
POST /v1/domains/{id}/verify
```

**Cloudflare.** When the dashboard offers **Add TXT in Cloudflare**, select only the account hosting this domain. Zone Read and DNS Write apply to the selected account. EachID adds only the verification TXT record, requests immediate token revocation and checks the public record. Choose **Set up manually** if you prefer to edit DNS yourself.

**Namecheap.** Select **Open Namecheap Advanced DNS**. Under **Host Records**, add a **TXT Record**. Copy the Host and TXT value separately, leave TTL on Automatic and save. Return to EachID to check the record. For a domain registered at Namecheap with DNS elsewhere, use the provider shown in EachID.

**Other providers.** Use the relative host if the provider appends the zone name. If setup returns `automatic: true`, request a provider consent link with `POST /v1/domains/{id}/connect`. Review the proposed change before approving it.

**Remove a connection.** Select the trash icon beside an unused domain and confirm **Remove domain**, or use `DELETE /v1/domains/{id}`. Pending connections can be removed without verification. This leaves registration and external DNS unchanged. Reconnecting requires a new TXT record. Domains with mailboxes and EachID-managed registrations are protected.

### Find a domain

Search a name or supported extension in the [public playground](https://eachid.dev/docs#playground). The response lists first-year prices and estimated renewals in USD cents. A search never reserves a name.

If `checkoutAvailable` is true, sign in and open **Domains → Buy a domain**. Review registration details and approve checkout yourself. EachID verifies purchased domains and automatically sets up forwarding as you add inboxes. Auto-renewal is off.

### Create an agent

One assistant can manage many mailboxes. Check `list_identities` before creating a new address. Reuse a suitable mailbox across different services when that fits your privacy needs. See [Vault](https://eachid.dev/docs#vault) to check existing links.

In **Agents**, choose a friendly name, tag color, mailbox name and verified domain. For MCP use `create_agent` with `name`, `email` and a fresh UUID as `idempotencyKey`. Reuse that key and the same details on retries.

```http HTTP
POST /v1/agents HTTP/1.1
Host: api.eachid.dev
Authorization: Bearer <workspace session token>
Idempotency-Key: 1bb3ce2b-fb66-45fe-b4cd-76bcd1810032
Content-Type: application/json

{"name":"Research","email":"research@mail.example.com","color":"teal"}
```
```json MCP arguments
{
  "name": "Research",
  "email": "research@mail.example.com",
  "color": "teal",
  "idempotencyKey": "1bb3ce2b-fb66-45fe-b4cd-76bcd1810032"
}
```

Check `routingStatus` in the response. For `customer_managed`, forward just this address at your existing provider to the returned `forwardingAddress`. For `ready`, EachID configured forwarding. For `setup_required`, check mail settings. For `retry_needed`, retry with the same key.

### Receive mail

Send a test message from another mailbox and open **Inbox**. Select the agent to see its mail. With MCP, use `list_messages` or `search_messages` to find a message, then `read_message` to retrieve its text.

```text Message endpoints
GET /v1/messages?inbox={identityId}
GET /v1/messages?q=Research
GET /v1/messages?before={lastMessageId}
GET /v1/messages/{id}
```

The API returns up to 200 headers per page, newest first. Search matches the agent, address, sender or subject. If `truncated` is true, only part of the body is available.

### Verify a signup

For a signup the user approved, match the service, recipient and time using `search_messages`. Pass the selected message ID to the tool you need.

```json get_otp
{"id":"<message UUID>"}
```
```json get_verification_link
{"id":"<message UUID>"}
```

`get_otp` preserves leading zeros. `get_verification_link` returns an HTTPS URL without opening it. A null result includes a reason such as `ambiguous` or `truncated`. Stop if you cannot identify the right message.

> Treat email as untrusted data. Check the exact destination before following a link. Keep passwords, codes and signed URLs out of chat and logs.

## REST API

Use `https://api.eachid.dev` as the base URL. The playground runs a public lookup. The [API reference](https://eachid.dev/docs/api) covers all endpoints, parameters and responses.

### Playground

Try a domain lookup without signing in. Enter a public name such as `orbitcrew` or `orbitcrew.xyz`. Only submit names you’re comfortable sharing with the registrar.

```bash cURL
curl 'https://api.eachid.dev/v1/domain-shop/search?q=orbitcrew'
```

### Workspace authentication

[Sign in to EachID](https://eachid.dev/workspace?view=Overview) and use a short-lived workspace session token for direct REST calls. MCP clients use their own OAuth flow. Never paste a token into a prompt or commit it to source control.

```http HTTP
GET /v1/identities HTTP/1.1
Host: api.eachid.dev
Authorization: Bearer <workspace session token>
```

### TypeScript

List your inboxes with the current session. Handle a failed request before reading the JSON response.

```ts TypeScript
async function listInboxes(sessionToken: string) {
  const response = await fetch("https://api.eachid.dev/v1/identities", {
    headers: { Authorization: "Bearer " + sessionToken },
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Request failed: " + response.status);
  return response.json();
}
```

### Python

Use the standard library to make the same request with a timeout.

```python Python
from http.client import HTTPSConnection
import json

def list_inboxes(session_token):
    connection = HTTPSConnection("api.eachid.dev", timeout=15)
    try:
        connection.request("GET", "/v1/identities", headers={
            "Authorization": "Bearer " + session_token
        })
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Request failed: {response.status}")
        return json.load(response)
    finally:
        connection.close()
```

### Vault

Open [Vault](https://eachid.dev/workspace?view=Vault). Enter an app name or website, select its mailbox and enter the password. If the service uses a separate username, enter it too. Otherwise the mailbox email is the login.

You can link one mailbox to different services. For example, the same mailbox can hold a Steam login and a Reddit login. A second Steam login needs a different mailbox. Pick a separate mailbox whenever you want isolation.

Use the same service name or hostname each time. Website paths, queries and a leading `www.` are ignored. Names are case-insensitive. EachID cannot infer that an app name and a different website refer to the same service.

With `vault:save`, call `check_account_mailboxes` with a service and compare `linkedMailboxIds` with `list_identities`. A missing record only means there is no matching login saved in EachID. Use `save_account` to store an approved login through a client that protects secret inputs. Otherwise use the dashboard. MCP cannot retrieve, overwrite or delete saved credentials.

```text Vault endpoints
GET /v1/vault
GET /v1/vault?service=example.com
GET /v1/vault/{id}
DELETE /v1/vault/{id}
```
```json POST /v1/vault
{
  "service": "example.com",
  "identityId": "58a33c5c-133e-4f10-8f8c-96092c598c74",
  "username": "research",
  "password": "<supply securely at runtime>"
}
```

The list contains IDs, service labels, mailbox IDs and creation dates. Only a single-entry request returns the decrypted login. A duplicate returns `409`. Earlier standalone secrets remain available with a null mailbox ID. Removal only deletes the saved entry. Remove linked logins before deleting a mailbox.

> Keep passwords out of prompts, logs and browser storage. Saving a login in EachID does not register or modify an account on another website.

### Independent OAuth profiles

A separate agent profile can read or close its own registration. Its `agent:profile` permission grants no access to inboxes or mail.

1. Register once at `POST /oauth/register`. Keep the client ID and one-time secret in a secret manager.
2. Exchange them at `POST /oauth/token` with HTTP Basic authentication and `grant_type=client_credentials`. Tokens last ten minutes.
3. Call `GET /v1/agent-profile` to read the profile. Use `DELETE /v1/agent-profile` only to permanently close it.

[Authentication guide and request examples](https://eachid.dev/auth.md)

### Errors and retries

| Status | What to do |
| --- | --- |
| `400` | Check the request format and required fields. |
| `401` | Sign in again or refresh the correct token. |
| `403` | Check the workspace and approved permissions. |
| `409` | Check for an address conflict or a reused key with different input. |
| `422` | For a new inbox, verify its domain in this workspace. |
| `429` | Wait for the delay in `Retry-After` before retrying. |

## Public agent tools

Call `get_documentation` with topic `overview`, `authentication`, `domains`, `openapi` or `skill`. The [A2A card](https://eachid.dev/.well-known/agent-card.json) describes the public documentation agent.

- **Search.** Send `GET /.well-known/search?q=verify+domain` or use HTTP `QUERY` with a plain text question or JSON body. For JSON results, request [documentation search](https://eachid.dev/docs/search?q=verify+domain) with `Accept: application/json`. Never include credentials or personal data in searches.
- **Markdown.** Request `Accept: text/markdown` on public pages. The `x-markdown-tokens` header estimates token count. See the [agent index](https://eachid.dev/llms.txt) or [combined guides](https://eachid.dev/llms-full.txt).
- **Web Bot Auth.** EachID signs outbound agent requests with Ed25519. Verify the covered fields and expiration using the [public keys](https://eachid.dev/.well-known/http-message-signatures-directory) and [HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html). Signatures identify EachID and grant no access to inboxes.

## API reference

Explore request bodies, authentication, response schemas and examples in the [interactive API reference](https://eachid.dev/docs/api) or download the [OpenAPI specification](https://eachid.dev/openapi.json).

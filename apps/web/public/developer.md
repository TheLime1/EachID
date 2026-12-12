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

**Copy agent setup** tells your assistant to download the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) and install it if the client supports skills. It can reuse an existing installation or load the instructions for the current session.

Use one hosted [MCP server](https://api.eachid.dev/.well-known/mcp/server-card.json) for public docs and personal workspace tools. Reuse an existing connection to this URL. Public documentation requires no sign-in.

```text Streamable HTTP
https://api.eachid.dev/mcp
```

Choose [Codex setup](#codex-setup) or [another harness](#harness-setup). You can also use a [Claude custom connector](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) or a [ChatGPT custom app](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) if your workspace allows it.

### Codex setup

**1. Merge the connection settings.** Open your active [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-reference), usually `~/.codex/config.toml`. Update existing EachID tables in place or add them once. Remove any `oauth_resource` override from the EachID entry. Preserve unrelated settings. If the connection already has the permissions you want, skip to the inbox count.

```toml Codex
[mcp_servers.eachid]
url = "https://api.eachid.dev/mcp"

[mcp_servers.eachid.oauth]
client_id = "https://chatgpt.com/oauth/codex/client.json"
callback_url = "http://127.0.0.1/callback"
```

**2. Approve workspace access together.** Run this command for the first sign-in or to upgrade an earlier read-only connection. Let Codex discover the resource from [EachID’s OAuth metadata](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp). The server-add command can start sign-in before you select permissions.

```bash Codex login
codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save
```

Review the [five permissions](#agent-permissions) before approving. They let Codex list, create and update inboxes, read mail across the workspace, connect and verify domains, and save new logins. MCP cannot delete workspace data or retrieve saved passwords.

**3. Check the inbox count.** Reload the client if needed, then ask Codex to call `list_identities` and report only the count. Zero is a successful result. This tests inbox listing without opening mail or changing data.

**If you see `invalid_target`**, remove `oauth_resource` from `[mcp_servers.eachid]` in the active configuration and repeat step 2. The authorization request should include the MCP URL exactly once as `resource`. Keep authorization URLs and tokens out of chat.

See the [Codex walkthrough](https://eachid.dev/blog/connect-codex-to-eachid) for task-specific permissions.

### Harness setup

For Codex, follow [Codex setup](#codex-setup) above. For other clients, run the command in your terminal or merge the JSON into your existing settings. Keep other servers intact. After signing in, call `list_identities` to verify the connection without reading mail.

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

**Connected but no sign-in prompt?** Public tools work before sign-in. If your client only starts OAuth during connection, select **Sign in on connect** and reconnect. The optional `EachID-Require-Auth: true` header requests the five workspace permissions together at startup. Review the client name and permissions before approving. Registration alone gives no workspace access.

**Another harness?** Use the same URL with Streamable HTTP and OAuth with PKCE. For a client that only launches local processes, the **Local stdio bridge** example runs [mcp-remote](https://github.com/punkpeye/mcp-remote) on your computer. The bridge handles tokens locally. If a task board delegates work to a separate agent, configure the agent that runs the task.

### Agent permissions

[OAuth discovery](https://api.eachid.dev/.well-known/oauth-protected-resource/mcp) offers all five permissions in one sign-in. Once approved, the same connection can use all the tools below. Earlier grants keep their original permissions. If your agent can list inboxes but needs approval to create one, reconnect with all five selected. You can keep a narrower grant if you prefer.

| Permission | Tools |
| --- | --- |
| `inboxes:read` | `list_identities` |
| `inboxes:write` | `create_agent`, `update_agent` |
| `domains:write` | `prepare_domain`, `verify_domain` |
| `vault:save` | `check_account_mailboxes`, `save_account` |
| `mail:read` | `list_messages`, `search_messages`, `read_message`, `get_otp`, `get_verification_link` |

> The `mail:read` scope covers the entire workspace. Selecting an inbox filters results but does not limit the agent’s permissions.

## Domains and inboxes

Every new agent needs an address on a verified domain. Connect a domain or subdomain you control. Multiple agents can share one domain.

### Verify a domain

Choose the exact hostname after the @ sign. Forward Email receives all mail for that hostname and relays it to EachID. Use a subdomain like `mail.example.com` to keep the current provider for `example.com`. The routing rule is public in DNS. EachID stores messages only for addresses you create.

1. In [Domains](https://eachid.dev/workspace?view=Domains), enter the hostname and select **Connect domain**. An authorized agent can also use `prepare_domain`.
2. Review the current mail servers in **DNS setup**. If you already receive email here, use a dedicated subdomain or agree on a mail migration before continuing.
3. Use **Set up with Cloudflare** when available, or copy the missing records into your provider’s DNS editor. Keep unrelated records and nameservers intact.
4. Select **Verify DNS** or call `verify_domain`. Both `verifiedAt` and `routingVerifiedAt` must be set before you create inboxes. If DNS is still updating, wait and retry. Keep all four records published.

For `mail.example.com` in the `example.com` zone, use the following hosts. Set TTL to **Automatic**. Copy the two TXT values directly from EachID, including the dollar sign in the routing rule.

| Record and host | Value to enter |
| --- | --- |
| TXT · `_eachid.mail` | Copy your `eachid-verification=…` value to prove ownership. |
| TXT · `mail` | Copy your `forward-email=…` rule to preserve the recipient’s mailbox name. |
| MX · `mail` | `mx1.forwardemail.net` with priority **0** |
| MX · `mail` | `mx2.forwardemail.net` with priority **0** |

For the root of a zone, use `_eachid` for ownership and `@` for the other three records. Choose **Show full names** if your provider expects complete DNS names. Once verified, new inboxes work without additional DNS changes.

**Check progress.** The setup endpoint and `prepare_domain` return `record.present` for ownership and `routing.records[].present` for mail. A match is `true`, a pending record is `false`, and an unavailable lookup is `null`. Retry unavailable checks before editing DNS. If `routing.status` is `conflict`, review all MX targets, their priorities and existing forwarding rules. Other mail servers on the same hostname prevent activation.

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

**Cloudflare.** The owner can select **Set up with Cloudflare** in Domains. Approve Zone Read and DNS Write for the account hosting the zone. EachID checks the records again, adds missing TXT and MX records in one batch, requests token revocation and checks public DNS. It skips matches and stops on conflicts. If DNS is still updating, wait and select **Verify DNS** again. Leave Cloudflare Email Routing on a separate hostname.

**Namecheap.** Select **Open Namecheap Advanced DNS**. Add missing TXT records under **Host Records**. Under **Mail Settings → Custom MX**, save both mail servers with priority 0 using the host shown in EachID. Switching from Namecheap forwarding replaces its mail routes. Preserve any other hosts’ mail settings. Return to EachID to check the records.

**Other providers.** Use the relative host if the provider appends the zone name. If setup returns `automatic: true`, request a consent link for the ownership TXT only with `POST /v1/domains/{id}/connect`. Add the three routing records separately.

**Remove a connection.** Select the trash icon beside an unused domain and confirm **Remove domain**, or use `DELETE /v1/domains/{id}`. Pending connections can be removed without verification. This leaves your DNS records unchanged. Reconnecting generates new values for both TXT records. Remove linked mailboxes before disconnecting a domain.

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

Mailbox names can contain up to 41 letters, digits, dots, underscores or hyphens. New addresses share the domain’s mail routing automatically. Send a test from another email account and confirm it appears in the right inbox.

### Receive mail

Send a test message from another mailbox and open **Inbox**. Select the agent to see its mail. With MCP, use `list_messages` or `search_messages` to find a message, then `read_message` to retrieve its text.

```text Message endpoints
GET /v1/messages?inbox={identityId}
GET /v1/messages?q=Research
GET /v1/messages?before={lastMessageId}
GET /v1/messages/{id}
GET /v1/messages/{id}?format=html
```

The API returns up to 200 headers per page, newest first. Search matches the agent, address, sender or subject. If `truncated` is true, only part of the body is available.

The inbox shows the sender’s name and From address when available. Sender details are unverified. Switch between **Formatted** and **Text** for messages with a saved HTML alternative. EachID blocks remote images and active content. Older messages and oversized alternatives may have only text.

The API and MCP return text by default. Request `format=html` to include filtered HTML in the API response when available. Render it in an isolated sandbox. Text is limited to 262,144 UTF-16 code units and incoming HTML to 524,288. Attachments are excluded.

Owners and administrators can permanently remove one message with the trash icon or `DELETE /v1/messages/{id}`. This keeps the mailbox connected. MCP has no delete permission.

### Verify a signup

**Before signup.** When you ask a browser agent to create a new account, it should first check whether you’re signed in to that service. For example, if you’re signed in to Steam, the agent should sign out of Steam in that browser without asking again, confirm sign-out and start the new signup. Other services and devices stay signed in. Skip this step when resuming a signup or verifying an email.

**Username and password.** For a new account, your agent chooses any missing credentials the site requires. It uses your mailbox for email logins. For a separate username, it checks availability on the site and tries another name if taken, unless you specified an exact match. It keeps the same mailbox.

For password-based signups, the agent generates a unique random password when you haven’t supplied one securely. After successful signup, it can save the accepted login in Vault with your approval. If the client cannot protect passwords, enter and save yours privately. This never changes an existing account’s password.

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

Use `https://api.eachid.dev` as the base URL. The playground reads the public MCP server card. The [API reference](https://eachid.dev/docs/api) covers all endpoints, parameters and responses.

### Playground

Fetch the public MCP server card to inspect the available tools and their inputs. You can run this example without an account.

```bash cURL
curl 'https://api.eachid.dev/.well-known/mcp/server-card.json'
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

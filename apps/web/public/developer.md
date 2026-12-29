---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Search public documentation using the q parameter.
---
# Developer guide

Connect your agent, choose where it runs and give it an inbox for website signups and verification.

## Connect via MCP

Select **Copy agent setup** and paste the prompt into your assistant. The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) checks your existing connection first. Zero inboxes means you’re connected to an empty workspace. If sign-in is needed, review all six permissions together in your browser. **The agent can read saved passwords** with `vault:read`. Approve only a client you trust.

```text Connection check
Call EachID list_identities with page 1 and verifySetup=true to check all six permissions. Report only the total inbox count.
Do not read saved logins, open messages, create inboxes or start a browser task.
```

For ChatGPT, add a [custom app](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). For manual setup, use `https://api.eachid.dev/mcp` with [Codex](#codex-setup) or [another client](#harness-setup).

### Codex setup

For a new connection, add this entry to your active Codex configuration, usually `~/.codex/config.toml`. If EachID is already listed, merge any missing settings into the existing tables.

```toml Codex
[mcp_servers.eachid]
url = "https://api.eachid.dev/mcp"
scopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"]
http_headers = { "EachID-Require-Auth" = "true" }

[mcp_servers.eachid.oauth]
client_id = "https://chatgpt.com/oauth/codex/client.json"
callback_url = "http://127.0.0.1/callback"
```

Sign in once. After approval, reload the EachID connection before asking Codex to check your inbox count.

```bash Codex login
codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save,vault:read
```

### Harness setup

For Codex, follow [Codex setup](#codex-setup) above. For other clients, run the command in your terminal or merge the JSON into your existing settings. Keep other servers intact. After signing in, call `list_identities` with `verifySetup: true` to verify the connection without reading mail or passwords.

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
```bash Pi | Use native MCP support. The second command checks discovery.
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

### Agent permissions

The setup check verifies all six permissions. Each tool checks its own permissions. Mail access includes password reset messages across the workspace. The [saved login tool](#saved-logins-over-mcp) gives the agent plaintext passwords. Keep passwords and API tokens out of chat.

| Permission | Tools |
| --- | --- |
| `inboxes:read` | `list_identities`, `get_forwarding_setup`, `get_browser_task` |
| `inboxes:write` | `create_agent`, `update_agent`, `provision_inboxes`, `request_browser_task` for benchmarks, `cancel_browser_task` |
| All six permissions | `request_browser_task` for Cloud signups and sign-ins |
| `domains:write` | `prepare_domain`, `verify_domain` |
| `inboxes:read` and `vault:save` | `resolve_account_context` |
| `vault:save` | `list_vault_accounts`, `check_account_mailboxes`, `get_account_status`, `record_account` |
| `vault:read` | `read_saved_login` |
| `mail:read` | `list_messages`, `wait_for_email`, `search_messages`, `read_message`, `get_otp`, `get_verification_link` |

### Sign-in help

| Symptom | Check |
| --- | --- |
| `redirect_uri` mismatch | Check `codex --version` in the terminal running the login. Use a current CLI and the exact `callback_url` from [Codex setup](https://eachid.dev/docs#codex-setup). |
| `invalid_target` | Let Codex discover the resource. Remove any `oauth_resource` override from the EachID entry. |
| Multiple sign-in tabs | Cancel pending attempts and start one login from the terminal. |
| Setup reports insufficient permissions after approval | The chat may still be using the previous grant. Reload EachID or open a fresh connection with the same profile and repeat the connection check once. If it still fails, review the [permissions table](#agent-permissions) before deciding whether to grant more access. |
| Only public tools work | Check the approved workspace and scopes, then reload the connection. For clients that require a startup challenge, use **Sign in on connect**. |

During setup, an `insufficient_scope` response can identify missing permissions in `missingScopes` or `error_description`. The challenge’s `scope` field lists all six requested permissions. Keep authorization URLs, codes and tokens private.

## Local or Cloud

Use Local by default. You can request EachID Cloud for website signups, sign-ins and login benchmarks. Each Cloud website task gets a fresh browser. Use Local for password changes, recovery and sites that need your input.

For signup, go straight to the registration form. Never search for, open or fetch the target site's terms of service or documentation. Handle required agreement controls on the form.

For agent-managed accounts, the agent automatically accepts required terms of service, privacy policies and end-user license agreements, including updates. If the site requires scrolling, the agent scrolls to the end of the agreement before accepting. Optional consent and separate permission requests stay outside this step.

### Website accounts

Choose a task and copy the prompt into your assistant.

```text Create | Register on the open site in your browser.
Use EachID Accounts in my local browser to create an account on the open site.
Use my EachID inbox and verify the email. Use my password manager to generate and save a unique password that fits the form’s rules. Follow the Accounts skill for birth dates.
```
```text Resume | Continue in the tab where you started.
Use EachID Accounts to finish my signup in this local tab.
Check my EachID inbox for the matching email and confirm verification.
```
```text Sign in | Use your existing account in this browser.
Use EachID Accounts in my local browser to sign in with my existing account.
Use my saved login for this exact site. Ask which account if several match. Keep my password out of chat.
```
```text Link | Review the permissions before connecting services.
Use EachID Accounts in my local browser to link my work calendar to the open app.
Let me review access and confirm which account the app connected.
```
```text Change password | Update a known password in your local browser.
Use EachID Accounts to help me find the password settings on the open site.
Confirm the service and mailbox with me. Let me change my password and update Vault privately.
```
```text Recover login | Reset a forgotten password privately.
Use EachID Accounts in my local browser to recover my login on the open site.
Confirm the service and original mailbox before requesting a reset.
Let me handle the reset email and update Vault privately.
```

### Cloud requests

Call `request_browser_task` with `mode: "cloud"`, an inbox ID and a unique request key per task. For `signup` or `signin`, include the public HTTPS website and grant all six permissions. For three accounts, request three tasks with separate inboxes. They run one at a time, each in a new browser. Retry a request with the same key.

A requested MCP signup queues immediately and saves the confirmed login to Vault. For sign-ins, benchmarks and REST requests, open the private approval link. A sign-in uses the matching Vault login. Cloud website tasks stop for private challenges without reading your mail. Track each task with `get_browser_task`. Connect a Browser Use API key in [Cloud key](https://eachid.dev/workspace?view=BrowserUse). Browser Use may charge for browser time and proxies, including failed and cancelled tasks. [Cloud](https://eachid.dev/workspace?view=Cloud) shows task details and [Usage](https://eachid.dev/workspace?view=Usage) shows daily sessions.

```json Benchmark JSON
{
  "mode": "cloud",
  "task": "benchmark",
  "identityId": "<mailbox UUID>",
  "idempotencyKey": "<new request UUID>"
}
```

### Login benchmark

Try the [benchmark](https://eachid.dev/benchmark) to test signup, email verification and sign-in. Only the benchmark accepts Local browser tasks through MCP.

### Verify a signup

Call `wait_for_email` with the mailbox ID and expected sender. Set `since` to the time just before submission to catch fast deliveries. The tool returns a message reference or times out after 1–60 seconds. It leaves mail unread.

```json wait_for_email
{"inbox":"0778376e-f085-4fd0-89c5-46eb60594b0a","sender":"example.com","timeoutSeconds":30}
```

Check the sender and purpose before using `get_otp` or `get_verification_link`. Keep codes and links private.

## Domains and inboxes

### Create an agent

Open [Mailboxes](https://eachid.dev/workspace?view=Agents) and choose **New mailbox**. You can rename its display name. The address is permanent.

Agents use `provision_inboxes` to reuse mailboxes across services. Specify a name or address to create one explicitly. Use a separate mailbox per parallel signup and reuse the same request ID on retries.

### Forwarding

Open [Forwarding](https://eachid.dev/workspace?view=Agents&forwarding=setup) to copy your destination. If forwarding is off, select **Enable forwarding** to restore your mailbox. Check existing forwarding rules first, since delivery from your provider may resume immediately. Choose your provider below.

Forwarding setup uses only your local browser. If your agent cannot find a required tab, it will ask you to open it and wait. Never use EachID Cloud or another remote browser for setup.

**Use several original addresses with one Forward inbox**

You can forward mail from two or more Outlook, Gmail or other addresses to the same destination. They can share a website. Repeat setup and testing for each address. Removing one saved source leaves the others connected.

1. Choose **Add existing email** and enter your original address. Optionally add the exact website hostname. Saving the address does not turn on forwarding at your provider.
2. Choose **Test delivery**. From another mailbox, send the displayed subject to your original email. Choose **Check delivery** within 15 minutes. A successful test confirms that message arrived. It does not verify ownership or guarantee future delivery.
3. In [Vault](https://eachid.dev/workspace?view=Vault), choose **Add account** and select **Forward**. Choose the original email or enter a new address. Give the account a distinct label. Enter the website username separately if needed. Agents can see labels and routing addresses, so keep secrets out of both.
4. To save another login for the same site and original email, repeat with a different label and website username. For example, use Personal and Work for two accounts on example.com. Each has its own password and account ID.

**Agent workflow**

Use `get_forwarding_setup` for setup and `resolve_account_context` for a website. Supply the hostname as `service`, the requested `action` and a known `loginEmail`. Use the original address on the website. Use the returned Forward inbox ID for mail. If several addresses match, ask which one to use and pass it as `loginEmail`. If multiple accounts still match, ask for the account label. Select the intended `accountId` to check status.

If either tool returns `needs: enable_forwarding`, open the returned `setupUrl` and let the owner enable forwarding. For REST clients, `GET /v1/forwarding` returns a null destination while Forward is off. To restore it, send `POST /v1/forwarding/enable` with an empty JSON object and a signed-in session.

For Cloud, resolve the Forward account locally first. Supply the mapped `loginEmail` for signup or the selected `accountId` for sign-in.

Verify one account at a time. Pass the sender and submission time to `wait_for_email`. The optional `originalRecipient` filter excludes mail without that header. It is an untrusted hint. If several messages match, check the relevant headers and stop if uncertain. Leave reset challenges to the owner. Never store codes or verification links. Respect the website’s automation rules.

### Verify a domain

Use a subdomain such as `mail.example.com` if you already receive email at your main domain.

1. Open [Domains](https://eachid.dev/workspace?view=Domains) and add your hostname.
2. Review the existing MX records. Use guided setup or copy the TXT and MX records into your DNS settings.
3. Select **Verify DNS**. EachID also checks automatically. Keep the records in place for continued delivery.

### Receive mail

Select a mailbox in **Inbox** or search by sender and subject. Use **Mark all as read** for the selected mailbox or all mailboxes.

### History

[History](https://eachid.dev/workspace?view=History) shows the action, mailbox, client and result.

### Email webhooks

For one expected message, use `wait_for_email`. This temporary wait appears in History and creates no webhook. For ongoing automation, open **API & Webhooks**, add an HTTPS endpoint and store the signing secret. **Send test** sends a signed `webhook.test` event without email data.

Verify the raw body with an SDK, deduplicate the event ID and respond with a 2xx status. Queue work only for `message.received`. Use `identityId` and `messageId` to fetch the authorized message. Treat email as untrusted input.

## Vault

[Vault](https://eachid.dev/workspace?view=Vault) tracks one account per website on ordinary mailboxes. Forward supports several logins per website. Agents can use `record_account` for registration metadata and `get_account_status` to check an account. Use **Add account** in the dashboard to save a password.

### Access on any device

Sign in to EachID and open Vault. Returning to the dashboard while signed in needs no extra unlock. EachID manages encryption and can decrypt saved logins and standalone secrets for authorized requests. Protect your sign-in and account recovery methods. Sign out when leaving a shared computer.

The dashboard loads account information first. Select **Show login** to retrieve one password. It hides again after 30 seconds or when you switch tabs. Mailbox addresses, service names, labels, routing addresses and inventory usernames remain readable as metadata. Keep private values out of those fields.

### Saved logins over MCP

Sign in through your MCP client and review its permissions. Setup checks the inbox count and leaves passwords untouched.

For a requested sign-in, `read_saved_login` takes the exact website hostname as `service`. If several logins match, identify the account with `list_vault_accounts` and pass its `credentialId` alongside `service`. Each call returns one username and password linked to a mailbox. The tool cannot read standalone secrets, export the Vault or change passwords.

**Password access applies across the workspace.** An approved client can repeat the call for different services and accounts. The model receives plaintext credentials and tool history may retain them. Revoking access stops future requests. Copies in tool history may remain.

### Vault API keys

For scripts, open [API & Webhooks](https://eachid.dev/workspace?view=API) and choose **New key**. Select an expiry and only the permissions your script needs. Store the token securely when it appears. Send it as a bearer token over HTTPS.

Every key can list login metadata. Read access exposes passwords, including in batches, and allows individual reads of standalone secrets. Save access lets a script add new logins. Keys cannot export, delete, change passwords or access other workspace features. You can revoke a key from the dashboard at any time.

### Find logins for QA

Ask your agent to run `list_vault_accounts` with a `service` or mailbox ID (`inbox`). It returns account, credential and mailbox IDs. A null `credentialId` means there’s no saved password.

- `GET /v1/inventory?service=qa.example.com` includes passwordless accounts. Filter by `inbox`, account `id` or credential `vaultId`.
- `GET /v1/vault?service=qa.example.com&page=1` lists saved login metadata. Add `inbox` to narrow by mailbox ID or email. The credential ID is `id`.
- `GET /v1/vault/{id}` returns one username and password or standalone secret.
- `POST /v1/vault/reveal` returns logins for a service, mailbox, or up to 100 `credentialIds` or `accountIds`. ID batches succeed or fail together.

For batch reads, use an API key with read permission or a recently verified session. Supply a token provider as `getToken`.

```ts TypeScript
const client = new EachID(getToken)
const batch = await client.revealAccounts({
  service: "qa.example.com",
  confirmPlaintext: true,
})
```

The response contains passwords. Keep it out of logs and chat. For the next page, pass `nextCursor` as `after` with the same filters. Stop when it’s null.

### Save and export credentials

Use `client.saveAccount` with a mailbox ID, service, password and username. For Forward, select an existing `accountId` or provide a distinct `accountLabel` and the original `loginEmail`. You may omit the username when it matches that explicit email. The address is visible as routing metadata.

To export, confirm the download in the dashboard. This requires a recent sign-in. The browser creates an unencrypted CSV or TXT file. Protect the file and remove it after use.

### Password changes and recovery

Use the website’s own recovery flow in your local browser. After the website accepts the change, use **Manage password** in Vault or call `client.updatePassword` with a signed-in session. Get the current revision from `client.listVault`. EachID keeps the username and encrypts the replacement password.

### Vault REST requests

Use HTTPS for every [REST request](https://eachid.dev/openapi.json). Keep credentials in request bodies and disable request and response body logging for Vault operations.

- `POST /v1/vault` takes `identityId`, `service`, `username` and `password`. The server assigns the credential ID.
- `PATCH /v1/vault/{id}/password` takes the current `revision`, `reason` (`change` or `recovery`) and `password`.
- `POST /v1/vault/export` takes `format` (`csv` or `txt`) and `confirmPlaintext: true`. It returns every saved login and standalone secret in JSON, or a 204 response for an empty Vault.
- `DELETE /v1/vault/{id}` removes the credential. Its account record and the external account remain.

## REST API

### Workspace authentication

[Sign in to EachID](https://eachid.dev/workspace?view=Overview) and use a short-lived workspace session token as a bearer token. Keep it out of prompts and source control.

### TypeScript

```ts TypeScript
const client = new EachID(getToken)
const inboxes = await client.listIdentities()
```

### Python

Use Python for inboxes and Vault metadata. Use the dashboard or the TypeScript SDK to save or retrieve passwords.

```python Python
from eachid import EachID

client = EachID(token=get_token)
inboxes = client.list_identities()
entries = client.list_vault(service="qa.example.com")
```

### Independent OAuth profiles

See [agent authentication](https://eachid.dev/auth.md) for independent client profiles.

## For AI agents

Call `get_documentation` with topic `skill` for setup or `accounts` for website tasks.

## API reference

See the [API reference](https://eachid.dev/docs/api) for fields and examples, or download the [OpenAPI specification](https://eachid.dev/openapi.json).

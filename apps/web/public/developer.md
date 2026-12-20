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

Select **Copy agent setup** and paste the prompt into your assistant. The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) guides you through sign-in and checks the inbox count. Zero means you’re connected to an empty workspace.

```text Connection check
Call EachID list_identities with page 1 and verifySetup=true to check all five permissions. Report only the total inbox count.
Do not open messages, create inboxes or start a browser task.
```

For ChatGPT, add a [custom app](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). For manual setup, use `https://api.eachid.dev/mcp` with [Codex](#codex-setup) or [another client](#harness-setup).

### Codex setup

Add this entry to `~/.codex/config.toml`.

```toml Codex
[mcp_servers.eachid]
url = "https://api.eachid.dev/mcp"
scopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save"]
http_headers = { "EachID-Require-Auth" = "true" }

[mcp_servers.eachid.oauth]
client_id = "https://chatgpt.com/oauth/codex/client.json"
callback_url = "http://127.0.0.1/callback"
```

Sign in once, then ask Codex to check your inbox count.

```bash Codex login
codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save
```

### Harness setup

For Codex, follow [Codex setup](#codex-setup) above. For other clients, run the command in your terminal or merge the JSON into your existing settings. Keep other servers intact. After signing in, call `list_identities` with `verifySetup: true` to verify the connection without reading mail.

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

### Agent permissions

Review all five permissions together on first connection. Setup verification and Cloud signup require all five. Limited connections can still use individual tools. Mail access covers the entire workspace. Agents cannot retrieve stored passwords.

| Permission | Tools |
| --- | --- |
| `inboxes:read` | `list_identities`, `get_forwarding_setup`, `get_browser_task` |
| `inboxes:write` | `create_agent`, `update_agent`, `provision_inboxes`, `request_browser_task`, `cancel_browser_task` |
| `domains:write` | `prepare_domain`, `verify_domain` |
| `inboxes:read` and `vault:save` | `resolve_account_context` |
| `vault:save` | `list_vault_accounts`, `check_account_mailboxes`, `get_account_status`, `record_account`, `save_account`, `request_password_change`, `get_password_change`, `update_password` |
| `mail:read` | `list_messages`, `wait_for_email`, `search_messages`, `read_message`, `get_otp`, `get_verification_link`, `find_recovery_email` |

### Sign-in help

| Symptom | Check |
| --- | --- |
| `redirect_uri` mismatch | Check `codex --version` in the terminal running the login. Use a current CLI and the exact `callback_url` from [Codex setup](https://eachid.dev/docs#codex-setup). |
| `invalid_target` | Let Codex discover the resource. Remove any `oauth_resource` override from the EachID entry. |
| Multiple sign-in tabs | Cancel pending attempts and start one login from the terminal. |
| Only inbox listing works | Reconnect once with all five permissions and reload the MCP connection. If your client keeps the old grant, open a new thread. |
| Only public tools work | Check the approved workspace and scopes, then reload the connection. For clients that require a startup challenge, use **Sign in on connect**. |

Keep authorization URLs, codes and tokens private.

## Local or Cloud

EachID agents default to Local. Use your browser for existing sessions, private verification and parallel tasks. Say “use EachID Cloud” to run a task in a fresh browser. A requested Cloud signup queues immediately and saves the confirmed login in Vault. Cloud sign-ins and benchmarks need separate approval.

For signup, go straight to the registration form. Never search for, open or fetch the target site's terms of service or documentation. Handle required agreement controls on the form.

For agent-managed accounts, the agent automatically accepts required terms of service, privacy policies and end-user license agreements, including updates. If the site requires scrolling, the agent scrolls to the end of the agreement before accepting. Optional consent and separate permission requests stay outside this step.

### Website accounts

Choose a task and copy the prompt into your assistant.

```text Create | Register on the open site in your browser.
Use EachID Accounts in my local browser to create an account on the open site.
Use my EachID inbox, verify the email and save the new login in Vault.
```
```text Resume | Continue in the tab where you started.
Use EachID Accounts to finish my signup in this local tab.
Check my EachID inbox for the matching email and confirm verification.
```
```text Sign in | Use your existing account in this browser.
Use EachID Accounts in my local browser to sign in with my existing account.
Let me enter my password privately if needed.
```
```text Link | Review the permissions before connecting services.
Use EachID Accounts in my local browser to link my work calendar to the open app.
Let me review access and confirm which account the app connected.
```
```text Change password | Update a known password in your local browser.
Use EachID Accounts to change my password for the account on the open site.
Confirm the service and mailbox with me. Let me approve the Vault replacement.
Update Vault only after the site accepts the new password. Keep all passwords private.
```
```text Recover login | Reset a forgotten password privately.
Use EachID Accounts in my local browser to recover my login on the open site.
Confirm the service and original mailbox before requesting a reset.
Let me handle the reset email privately and approve any Vault replacement.
```
```text Cloud signup | Start a registration in a fresh Cloud browser.
Use EachID Accounts to request an EachID Cloud signup.
Use the website and inbox I specified. Start the signup without another approval.
Track the same task ID and report whether verification and Vault storage succeeded.
```
```text Cloud sign-in | Propose a sign-in using a login already in Vault.
Use EachID Accounts to request an EachID Cloud sign-in.
Confirm the website and mailbox with me, then send me the private review link.
After I approve, track that task and report the result. Keep credentials private.
```

### Cloud requests

Cloud includes **200 credits per month**. Only successful tasks use credits. A short sign-in can use fewer credits than a multi-step signup. Check [Cloud](https://eachid.dev/workspace?view=Cloud) for each task, [Usage](https://eachid.dev/workspace?view=Usage) for daily totals and [Billing](https://eachid.dev/workspace?view=Billing) for renewals.

Call `request_browser_task` once for the requested site and inbox. Only share a private review link if the task is pending. Track queued tasks with `get_browser_task`. Confirm `credentialSaved` for signups. Check the website and Vault before retrying a failed submission.

```json Sign-in JSON
{
  "mode": "cloud",
  "task": "signin",
  "website": "https://example.com/login",
  "identityId": "<mailbox UUID>",
  "idempotencyKey": "<new request UUID>"
}
```
```json Signup JSON
{
  "mode": "cloud",
  "task": "signup",
  "website": "https://example.com/signup",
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

Open [Forwarding](https://eachid.dev/workspace?view=Agents&forwarding=setup) to copy your destination. Choose your provider below.

Forwarding setup uses only your local browser. If your agent cannot find a required tab, it will ask you to open it and wait. Never use EachID Cloud or another remote browser for setup.

**Use several original addresses with one Forward inbox**

You can forward mail from two or more Outlook, Gmail or other addresses to the same destination. They can share a website. Repeat setup and testing for each address. Removing one saved source leaves the others connected.

1. Choose **Add existing email** and enter your original address. Optionally add the exact website hostname. Saving the address does not turn on forwarding at your provider.
2. Choose **Test delivery**. From another mailbox, send the displayed subject to your original email. Choose **Check delivery** within 15 minutes. A successful test confirms that message arrived. It does not verify ownership or guarantee future delivery.
3. In [Vault](https://eachid.dev/workspace?view=Vault), choose **Add account** and select **Forward**. Choose the original email or enter a new address. Give the account a distinct label. Enter the website username separately if needed. Agents can see labels and routing addresses, so keep secrets out of both.
4. To save another login for the same site and original email, repeat with a different label and website username. For example, use Personal and Work for two accounts on example.com. Each has its own password and account ID.

**Agent workflow**

Use `get_forwarding_setup` for setup and `resolve_account_context` for a website. Supply the hostname as `service`, the requested `action` and a known `loginEmail`. Use the original address on the website. Use the returned Forward inbox ID for mail. If several addresses match, ask which one to use and pass it as `loginEmail`. If multiple accounts still match, ask for the account label. Select the intended `accountId` for status, password changes and recovery.

For an explicitly requested Cloud task, first use `resolve_account_context` locally. If the choice is unclear, ask the owner and resolve again. Pass the selected `accountId` to `request_browser_task` for sign-in, or the mapped `loginEmail` for signup. Only sign-in needs the private review link. Track a new signup immediately. Cloud signup supports one email-based login per original address and website. Use Local for another username on the same address or for private verification.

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

[Vault](https://eachid.dev/workspace?view=Vault) tracks one account per website on ordinary mailboxes. Forward supports multiple distinct logins per website. Use **Add account** for a password, passwordless or single sign-on login. Agents use `record_account` for registrations, `save_account` for logins and `get_account_status` to check one account.

### Vault API keys

Only the signed-in dashboard can list, create or revoke keys. Open [API & Webhooks](https://eachid.dev/workspace?view=API), choose **New key** and save the key when it appears. Send it as an `Authorization: Bearer` token from your server. Keys list Vault metadata by default. Enable **Read passwords** for individual and filtered reads or **Save new logins** for `POST /v1/vault`. Keys cannot export, delete, change passwords or access other workspace features.

### Find logins for QA

Ask your agent to run `list_vault_accounts` with a `service` or mailbox ID (`inbox`). It returns account, credential and mailbox IDs. A null `credentialId` means there’s no saved password.

- `GET /v1/inventory?service=qa.example.com` includes passwordless accounts. Filter by `inbox`, account `id` or credential `vaultId`.
- `GET /v1/vault?service=qa.example.com&page=1` lists saved login metadata. Add `inbox` to narrow by mailbox ID or email. The credential ID is `id`.
- `GET /v1/vault/{id}` returns one login by credential ID.
- `POST /v1/vault/reveal` returns usernames and passwords for a service, mailbox, or up to 100 `credentialIds` or `accountIds`. ID batches succeed or fail together.

For batch reads, use a key with password access or a recently verified administrator session. Keep passwords out of logs and chat.

```python Python
from eachid import EachID

client = EachID(token=get_token)
batch = client.reveal_accounts(service="qa.example.com", confirm_plaintext=True)
```

For the next page, pass `nextCursor` as `after` with the same filters. Stop when it’s null.

### Password changes and recovery

Use the website’s own recovery flow in your local browser. After the website accepts the change, update Vault. An agent must request your approval with `request_password_change` and use protected inputs for `update_password`.

## REST API

### Workspace authentication

[Sign in to EachID](https://eachid.dev/workspace?view=Overview) and use a short-lived workspace session token as a bearer token. Keep it out of prompts and source control.

### TypeScript

```ts TypeScript
const client = new EachID(getToken)
const inboxes = await client.listIdentities()
```

### Python

```python Python
from eachid import EachID

client = EachID(token=get_token)
inboxes = client.list_identities()
```

### Independent OAuth profiles

See [agent authentication](https://eachid.dev/auth.md) for independent client profiles.

## For AI agents

Call `get_documentation` with topic `skill` for setup or `accounts` for website tasks.

## API reference

See the [API reference](https://eachid.dev/docs/api) for fields and examples, or download the [OpenAPI specification](https://eachid.dev/openapi.json).

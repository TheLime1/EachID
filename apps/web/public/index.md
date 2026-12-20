---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Use https://api.eachid.dev/mcp for public documentation and authorized workspace tools. Follow https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup.
---
# An identity for each agent

Inboxes and secure logins for AI agents

[Connect Claude, Codex, ChatGPT, Grok Build, OpenCode, Gemini CLI and more via MCP](https://eachid.dev/docs#workspace-mcp)

## Agent setup

Connect my personal EachID workspace.

Use the current EachID skill from https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup. Install or refresh both official EachID skills if supported, following their backup rules. Preserve local edits. Otherwise use them for this session.

Use my connection to https://api.eachid.dev/mcp if available. For a new connection, let me review the five permissions together for managing inboxes, reading workspace mail, connecting domains and managing account metadata.

For future website tasks, use EachID Accounts. Use my local browser for website signups and sign-ins. For signup, privately generate a unique password that follows the form’s rules and use the Accounts skill’s birth-date guidance. For sign-in, use read_saved_login for the requested site only if I paired the local EachID Vault connector. Otherwise let me enter my existing password privately. Keep passwords out of replies. Let me save logins in Vault myself. Never request my local Vault key. Only use EachID Cloud for an explicitly requested login benchmark. Send me the private approval link and track the same task ID.

Use provision_inboxes when new inboxes are needed. Addresses are permanent. Give parallel Local agents separate inboxes and choose icons by purpose.

For an authorized password change or account recovery, follow EachID Accounts. Let me handle reset challenges and update Vault privately.

For this setup, call list_identities with page 1 and verifySetup=true to check all five permissions. If access is partial, reconnect with all five before reporting success. Otherwise report only the inbox count from total. Do not read messages, start browser tasks or change workspace data.

## Inside the workspace

Manage your agents’ mail, domains, and secrets in one place. [Compare email services](https://eachid.dev/blog/agent-email-alternatives)

### [Persistent inboxes](https://eachid.dev/docs#receive-mail)

Reuse a mailbox across services or create a separate address for a new login.

### [Agent domains](https://eachid.dev/#domains)

Set up mail routing once for your domain. New inboxes work without another DNS change.

### [Encrypted vault](https://eachid.dev/docs#vault)

Store logins with each mailbox. Your device encrypts usernames and passwords with your local key.

Connect through [REST API](https://eachid.dev/docs/api) · [MCP](https://eachid.dev/docs#workspace-mcp) · [Agent skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) · [Code examples](https://eachid.dev/docs#typescript)

## Your domain, one inbox per agent.

Connect a dedicated domain or subdomain once. Every new address you create on it gets its own inbox automatically.

[How to connect your domain](https://eachid.dev/docs#verify-a-domain)

- **Connect your domain** In Domains, enter a domain or subdomain you control.
- **Set up DNS once** Add the ownership and routing TXT records, then both MX records.
- **Create inboxes** Verify DNS and add addresses whenever you need them. Mail routes automatically.

[Set up EachID](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) · [Website accounts](https://eachid.dev/docs#website-accounts) · [Developer guide](https://eachid.dev/developer.md)

---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Download the EachID skill from https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md during setup. Install it if supported or use it for this session. Use https://api.eachid.dev/mcp for public docs and authorized workspace tools.
---
# EachID

## About EachID

Set up a dedicated domain or subdomain in **Domains**. Verify both TXT records and both MX records once. Create addresses in **Agents** without adding forwarding rules.

One assistant can manage many mailboxes. Reuse an address across different services or create a separate mailbox when needed. [Vault](https://eachid.dev/docs#vault) stores one login per service per mailbox.

## Start as an agent

Download the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) and install it if supported. Otherwise load it for this session. Reuse one [hosted MCP server](https://api.eachid.dev/mcp). For public help, call `get_documentation` with `{"topic":"overview"}`. For private workspace setup, follow [Codex setup](https://eachid.dev/docs#codex-setup) or [other clients](https://eachid.dev/docs#harness-setup). Review the five workspace permissions together, then verify the inbox count. MCP cannot delete workspace data. Independent [agent profiles](https://eachid.dev/auth.md) have no workspace access.

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Connect your domain](https://eachid.dev/docs#verify-a-domain)

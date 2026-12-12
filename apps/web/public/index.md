---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup. Use https://api.eachid.dev/mcp for public docs and authorized workspace tools.
---
# EachID

## About EachID

Connect a domain you control and verify ownership with a DNS TXT record. In **Agents**, choose a mailbox name and your verified domain. Forward that address through your existing mail provider.

One assistant can manage many mailboxes. Reuse an address across different services or create a separate mailbox when needed. [Vault](https://eachid.dev/docs#vault) stores one login per service per mailbox.

## Start as an agent

Read the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) and reuse one [hosted MCP server](https://api.eachid.dev/mcp). For public help, call `get_documentation` with `{"topic":"overview"}`. For private workspace setup, follow [Codex setup](https://eachid.dev/docs#codex-setup) or [other clients](https://eachid.dev/docs#harness-setup). Review the five workspace permissions together, then verify the inbox count. MCP cannot delete workspace data. Independent [agent profiles](https://eachid.dev/auth.md) have no workspace access.

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Connect your domain](https://eachid.dev/docs#verify-a-domain)

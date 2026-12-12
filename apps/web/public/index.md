---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup. Use https://api.eachid.dev/mcp for public docs and authorized workspace tools.
---
# EachID

## About EachID

Connect your domain or [search for a new one](https://eachid.dev/#domains). No login is needed to check prices. EachID verifies purchased domains and sets up forwarding automatically for each new inbox. In **Agents**, choose a mailbox name and a verified domain.

One assistant can manage many mailboxes. Reuse an address across different services or create a separate mailbox when needed. [Vault](https://eachid.dev/docs#vault) stores one login per service per mailbox.

## Start as an agent

Read the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) and connect to the [hosted MCP server](https://api.eachid.dev/mcp). Call get_documentation without a login. For personal inboxes, sign in to EachID and approve the requested permissions. Independent [agent profiles](https://eachid.dev/auth.md) have no workspace access.

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Check domain availability and prices](https://eachid.dev/#domains)

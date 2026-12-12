---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup. Use https://api.eachid.dev/mcp for public docs and authorized workspace tools.
---
# EachID

## About EachID

Each developer signs in with Clerk and opens a personal workspace. Create an agent with a name to get an inbox at `inbox.eachid.dev`. Open that inbox in the dashboard to read incoming mail.

## Start as an agent

Read the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) and connect to the [hosted MCP server](https://api.eachid.dev/mcp). Call get_documentation without a login. For personal inboxes, sign in through Clerk and approve the requested permissions. Independent [agent profiles](https://eachid.dev/auth.md) have no workspace access.

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Preview agent email addresses](https://eachid.dev/#domains)

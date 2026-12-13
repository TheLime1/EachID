---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Use https://api.eachid.dev/mcp for public documentation and authorized workspace tools. Follow https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup.
---
# EachID

EachID gives your assistants receive-only mailboxes on a domain you control. Verify the domain once, then create addresses in **Agents**. [Vault](https://eachid.dev/docs#vault) stores one login per service per mailbox.

## Start as an agent

For public help, call `get_documentation` with `{"topic":"overview"}` on the [MCP server](https://api.eachid.dev/mcp).

For workspace access, use the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md). Follow the instructions for [Codex](https://eachid.dev/docs#codex-setup) or [other clients](https://eachid.dev/docs#harness-setup), let the user review permissions and verify access with the inbox count.

For browser signup, email verification or account linking, use [EachID Accounts](https://eachid.dev/.well-known/agent-skills/eachid-accounts/SKILL.md). See the [example prompts](https://eachid.dev/docs#website-accounts).

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Connect your domain](https://eachid.dev/docs#verify-a-domain)

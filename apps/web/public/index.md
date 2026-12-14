---
agent:
  endpoint: "https://eachid.dev/.well-known/search?q={query}"
  method: GET
  documentation: https://eachid.dev/developer.md
  instructions: Use https://api.eachid.dev/mcp for public documentation and authorized workspace tools. Follow https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup.
---
# EachID

Create receive-only mailboxes in **Agents** using your GitHub username on eachid.email or a verified custom domain. [Vault](https://eachid.dev/docs#vault) stores one login per service per mailbox.

## Start as an agent

For public help, call `get_documentation` with `{"topic":"overview"}` on the [MCP server](https://api.eachid.dev/mcp).

For workspace access, use the [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md). Follow the instructions for [Codex](https://eachid.dev/docs#codex-setup) or [other clients](https://eachid.dev/docs#harness-setup), let the user review permissions and verify access with the inbox count.

For signup, verification or account linking, use [EachID Accounts](https://eachid.dev/.well-known/agent-skills/eachid-accounts/SKILL.md). Default to the user's Local browser. Request EachID Cloud only when asked and share the private approval link. [Choose a browser](https://eachid.dev/docs#local-or-cloud) or [copy a prompt](https://eachid.dev/docs#website-accounts).

## Discover the API

- [Developer guide](https://eachid.dev/docs)
- [Agent email guides and comparisons](https://eachid.dev/blog)
- [AI agent login benchmark](https://eachid.dev/benchmark)
- [Pricing](https://eachid.dev/pricing.md)
- [Agent reference index](https://eachid.dev/llms.txt)
- [OpenAPI specification](https://eachid.dev/openapi.json)
- [Search public documentation](https://eachid.dev/.well-known/search?q=agent+inboxes)
- [EachID MCP server](https://api.eachid.dev/mcp)
- [Connect your domain](https://eachid.dev/docs#verify-a-domain)

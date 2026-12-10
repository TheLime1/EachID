---
name: eachid
description: List the signed-in user's organization-scoped inbox identities with EachID.
---

Use the read-only `list_identities` MCP tool, or run `bun packages/cli/index.ts identities --json` from the checkout. Supply a short-lived Clerk session token with an active organization through the process environment variable `EACHID_TOKEN`. The default API is the hosted Railway service. Use `EACHID_API_URL` to select a trusted development server. When the token expires, obtain a fresh session token. Never include it in prompts or command arguments.

# EachID
A static walkthrough of a customer-owned identity workspace for agents. Explore domains, inbound inboxes, account records, vault metadata, agents, integrations and settings with fictional Atlas Studio data.

## Run locally
Use Node 24 and Bun 1.4.5 from the repository root.

```sh
bun install --frozen-lockfile
bun run dev
```

To serve the production build:

```sh
bun run build
bun run preview
```

Open port 3000. The self-contained site is in `apps/web/dist/client`, with prerendered pages at `/`, `/workspace` and `/docs`. It can be served by a static host with directory indexes. Fonts and interface assets are bundled locally.

## Developer tools
- `bun run --cwd apps/api dev` serves fixture identities at `http://127.0.0.1:3100/v1/identities`. Its OpenAPI description ships with the static docs.
- `bun packages/cli/index.ts identities --json` prints the same fixture set.
- `bun packages/mcp/index.ts` exposes the read-only demo identity list over stdio.
- TypeScript and Python clients are in `packages/sdk` and `packages/python`. An installable agent guide lives in `skills/eachid`.

## Verification
```sh
bun run build
bun run check
bun run test
bunx playwright install chromium
bun run test:browser
```

Set `CHROMIUM_PATH` to use an existing Chromium executable. GitHub Actions runs the build, type checks, API tests and Chromium tests on pull requests and pushes to `main`.

## Deployment

The [live site](https://web-production-54430a4d.up.railway.app) runs in the EachID project's `web` service in the `civian` Railway workspace. On pushes to `main`, Railway waits for GitHub Actions to pass, builds with `bun run build`, starts the server with `bun run preview` and checks `/` before routing traffic to the new release.

## Integration status
The demo runs without environment variables. It reads fixtures from `packages/contracts` and performs filtering in the browser. Clerk is the intended workspace account provider and Whop handles future billing. Their SDKs are installed for subsequent implementation. Live sign-in, subscriptions, registrar purchases, DNS, inbound delivery, verification, credential encryption, API authorization and account mutations still require backend implementation and provider configuration. Vault rows contain metadata only.

The Hono API is a loopback-only fixture server. The Drizzle schema is a starting point for Railway PostgreSQL. Cloudflare Workers, R2, Queues and Workflows are planned for inbound processing. Production currently serves the static web app.

## Scaffolds
Generated using create-turbo, the TanStack CLI, create-hono and Bun init. The dashboard uses React, Tailwind, TanStack Query and Zustand. UI components come from shadcn/ui, Magic UI and ReUI. Their licenses are in `licenses/`.

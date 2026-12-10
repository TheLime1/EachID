---
name: verify-eachid-web
description: Build the EachID web app and verify its public pages, pricing navigation, and workspace entry flow in Chromium.
---

# Verify EachID web

## Launch

From the repository root, use the Node and Bun versions specified in `package.json`. Run `bun install --frozen-lockfile` when dependencies are missing. Run `bun run build` before `bun run check` so TanStack Router regenerates its file routes.

## Drive the built app

Run `bun run test:browser`. Playwright starts the static preview on port 3000. If another server already owns that port, check that it serves this build before reusing it. Install Chromium with `bunx playwright install chromium` or set `CHROMIUM_PATH` to a local Chromium executable.

The public checks exercise the landing page, pricing, workspace deep links, documentation, and agent discovery. For a visual pass, run `bun run preview`, then inspect `/`, `/pricing`, and `/workspace` at desktop and phone widths. Confirm navigation stays visible, controls can receive keyboard focus, and the page has no horizontal overflow.

## Signed-in workspace

Use a development Clerk account and a development API configured through `VITE_CLERK_PUBLISHABLE_KEY` and `VITE_EACHID_API_URL` at build time. Open Overview, Agents, Messages, Domains, and Vault. Check an empty collection and a populated collection. Create an agent in the test workspace and follow Open inbox. Use a disposable value for vault reveal and hide. Domain registration quotes and purchase confirmation are separate from workspace subscription pricing.

## Evidence

Record which build, viewport sizes, routes, and checks passed. Capture screenshots with test data and hidden secrets. Distinguish fixture-backed checks from checks using a real Clerk account. `bun run test` also exercises server and edge behavior. Its database cases require a disposable Postgres database configured through `TEST_DATABASE_URL`.

# EachID

Each Clerk user has a personal developer workspace. Connect GitHub and choose a mailbox in **Agents**, or use a verified custom domain. New agents require a full email address in both REST and MCP. The developer can open each inbox, read incoming messages, manage custom domains and access their encrypted vault.

| Service | Address |
| --- | --- |
| Workspace | [eachid.dev/workspace](https://eachid.dev/workspace) |
| Cloudflare frontend | [Worker URL](https://eachid.eachid.workers.dev) |
| Developer guide | [Documentation and OpenAPI explorer](https://eachid.dev/docs) |
| Railway API | [Database readiness check](https://web-production-54430a4d.up.railway.app/health) · [Custom hostname](https://api.eachid.dev/health) |

The frontend uses TanStack Start and React, with prerendered pages at `/`, `/workspace` and `/docs`. The Hono API runs on Bun and stores workspace data in Railway PostgreSQL through Drizzle. Clerk manages developer sign-in and session tokens.

## Shared inboxes on eachid.email

Opening a personal workspace calls `GET /v1/inbox-prefix`. The API reserves the verified GitHub username from Clerk once per workspace and creates the protected forwarding inbox, for example `lime1.forward@eachid.email`. Only its color is editable. Entering `gaming` as GitHub user `lime1` creates `lime1.gaming@eachid.email`. Never reassign an existing prefix after a rename.

Enable Cloudflare Email Routing at the apex of `eachid.email` and send the catch-all to `eachid-email`. The Worker passes the SMTP envelope recipient to the API, which rejects unallocated addresses. No per-user DNS or forwarding rules are needed.

## Forward mail from existing accounts

Open [forwarding settings](https://eachid.dev/workspace?view=Agents&forwarding=setup) for your destination and website mappings. The [provider guide](https://eachid.dev/docs#forwarding) includes browser prompts for Gmail, Outlook, Hotmail, Proton Mail, Yahoo Mail and iCloud Mail. Use dedicated accounts. Anyone granted workspace mail access can read forwarded messages.

For a forwarded login, call `get_forwarding_setup` with the website hostname as `service`. The saved `loginEmail` identifies the website account. Use the forwarding inbox for message delivery. The optional `originalRecipient` comes from untrusted mail headers and cannot establish ownership. Only the SMTP envelope selects the inbox.

### Optional Microsoft connection

1. [Register an application](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) for personal Microsoft accounts. Configure a **Web** redirect URI matching `FRONTEND_ORIGIN` plus `/workspace`, for example `https://eachid.dev/workspace`.
2. Configure delegated Microsoft Graph permissions `User.Read`, [`MailboxSettings.Read`](https://learn.microsoft.com/en-us/graph/api/mailfolder-list-messagerules?view=graph-rest-1.0) and [`MailboxSettings.ReadWrite`](https://learn.microsoft.com/en-us/graph/api/mailfolder-post-messagerules?view=graph-rest-1.0). Set `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET` and `FRONTEND_ORIGIN` on the API server. Keep the client secret out of the web build and MCP inputs.
3. Test **Connect Outlook** with a dedicated personal account. Confirm the Inbox redirect points to the assigned destination and verify delivery with a new message. Use **Disconnect** to remove the rule. EachID retains no Microsoft tokens. Manual forwarding remains available without these app credentials.

## Use your own inbox domain

1. Sign in to your workspace. Open **Domains** and add the exact hostname that will follow `@` in your inbox addresses. EachID issues a TXT challenge for that hostname.
2. Publish the ownership TXT, routing TXT and both MX records at the authoritative DNS provider. Changing MX affects all incoming mail for that hostname. Use a dedicated subdomain for agents if existing mail must stay separate.
3. Select **Verify DNS** and check both ownership and routing. Create inboxes without further DNS changes.
4. Send a test message from another mailbox and open **Inbox**. The Worker accepts up to 8 MiB of MIME and forwards text plus a bounded HTML alternative. The API sanitizes HTML and encrypts the body. The reader displays the From header when available. Only the envelope recipient selects the inbox. Attachments are excluded.

Forward Email uses a public DNS substitution rule to carry the domain route key and recipient in the envelope. Enable Cloudflare Email Routing subaddressing and route the base recipient `agent@inbox.eachid.dev` to the `eachid-email` Worker. No mailbox-specific provider records are required.

## Develop locally

Use Node 24, Bun 1.4.5, a development PostgreSQL database and a Clerk application that allows personal accounts. Install from the repository root with `bun install --frozen-lockfile`.

Set the following in ignored `.env.local` files in the respective app directories, or supply them through the process environment.

| Target | Variables |
| --- | --- |
| `apps/web` | `VITE_CLERK_PUBLISHABLE_KEY` from the development Clerk instance and `VITE_EACHID_API_URL=http://127.0.0.1:3100`. Both are public build settings. |
| `apps/api` | `DATABASE_URL` for the development database, `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the same instance, and `CLERK_AUTHORIZED_PARTIES=http://localhost:3000`. The authorized parties are a comma-separated list of exact frontend origins. |
| `apps/api` | `VAULT_KEK_BASE64` containing 32 cryptographically random bytes encoded as standard base64 and `EMAIL_INGEST_SECRET` containing a separate random bearer credential of at least 32 characters. |
| `apps/api` (optional) | `PORT` defaults to 3100. Set `FRONTEND_ORIGIN` to an origin in `CLERK_AUTHORIZED_PARTIES` to redirect requests for the three frontend paths. |
| `apps/email` on Cloudflare | Bind `EMAIL_API_ORIGIN` to the trusted HTTPS API origin and `EMAIL_INGEST_SECRET` to the same delivery credential configured on the API. |

From the root, run the migration once, then start the API and frontend in separate terminals.

```sh
bun run --cwd apps/api migrate
bun run --cwd apps/api dev
```

```sh
bun run dev
```

Open `http://localhost:3000/workspace` and sign in. A successful `GET /health` on port 3100 verifies database connectivity.

## Developer clients

Use the developer's Clerk bearer token with `POST /v1/agents` and a JSON body such as `{"name":"Research","email":"research@example.com"}` to create an agent and its inbox. Supply the same UUID in the `Idempotency-Key` header when retrying the same creation request. Personal and organization records have separate owners. API callers can select their active Clerk organization with `X-EachID-Workspace: organization`.

Agents can register a standalone profile without browser sign-in. The [authentication guide](https://eachid.dev/auth.md) documents registration, the OAuth client credentials grant, profile access and account closure. Agent profiles are separate from developer-owned inboxes.

## Connect an agent

Choose **Copy agent setup** on [EachID](https://eachid.dev/) and paste the prompt into your assistant. The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) connects the client to `https://api.eachid.dev/mcp` over Streamable HTTP. Public documentation is available through `get_documentation`.

Use [EachID Accounts](skills/eachid-accounts/SKILL.md) for website signup, email verification, sign-in and linking accounts. Install it as `eachid-accounts` or call `get_documentation` with topic `accounts`. The assistant uses the browser for website actions and EachID for authorized mailbox and Vault operations. See [example prompts](https://eachid.dev/docs#website-accounts).

For manual configuration, follow [Codex setup](https://eachid.dev/docs#codex-setup) or the [client guide](https://eachid.dev/docs#harness-setup). Review the five workspace permissions in the browser and verify access with `list_identities`. Each tool checks its own scope. The [server card](https://api.eachid.dev/.well-known/mcp/server-card.json) publishes the schemas.

For a new deployment, register the full endpoint in Clerk under Agents → MCP servers. Enable audience claims, PKCE and Client ID Metadata Documents (CIMD). Prefer published identities such as the [Codex client identity](https://chatgpt.com/oauth/codex/client.json). Production also publishes dynamic client registration for clients without CIMD under OAuth applications → Settings. This opens public client registration and forces consent for all OAuth flows. Allow the five custom OAuth scopes for dynamic clients. Keep S256 and exact audience checks enabled. See [harness setup](https://eachid.dev/docs#harness-setup) for clients that need a challenge on initialization.

| Scope | Tools |
| --- | --- |
| `inboxes:read` | list_identities, get_forwarding_setup, get_browser_task |
| `mail:read` | list_messages, search_messages, read_message, get_otp, get_verification_link, find_recovery_email |
| `inboxes:write` | create_agent, update_agent, provision_inboxes, request_browser_task, cancel_browser_task |
| `domains:write` | prepare_domain, verify_domain |
| `vault:save` | check_account_mailboxes, get_account_status, record_account, save_account, request_password_change, get_password_change, update_password |

The MCP handler reports authenticated activity and authorization failures to Clerk MCP Analytics. Tool arguments and results are excluded. Signed-in clients can call `submit_feedback` to send a report to the EachID instance under Agents → Feedback. The report includes the submitted fields and verified user and client IDs. Keep mail, credentials, and personal details out of reports. Anonymous GET probes receive the OAuth challenge with the five scopes. Public documentation and discovery remain available over POST.

The production web build reads the public `VITE_SENTRY_DSN` repository variable and uses the commit SHA as `VITE_SENTRY_RELEASE`. Browser monitoring reports unhandled errors with first-party bundle frames, stripping exception text and query strings. It does not enable replay or performance tracing. Omit the DSN to disable reporting.

For an authorized signup, both verification tools take one message ID. They return only `otp` or `verificationLink` and never visit links. A null value includes a reason. This limits what the model receives in that call. The underlying `mail:read` permission still allows reading the full message.

The issuer comes from `CLERK_PUBLISHABLE_KEY`. For local development use a separate Clerk instance and set `MCP_RESOURCE_URL=http://127.0.0.1:3100/mcp` to match the registered resource. Discovery is at `/.well-known/oauth-protected-resource/mcp`. The independent profile grant and REST session tokens cannot authorize MCP tools. Direct REST and SDK clients still use Clerk sessions.

The homepage, developer guide and pricing page support `Accept: text/markdown` directly in the Worker. The [agent index](https://eachid.dev/llms.txt) links to the skill, API reference and public guides. The combined reference at `/llms-full.txt` and approximate token counts are generated at build time.

Cloudflare Search for Agents handles `/.well-known/search` on the production hostname and injects search metadata into HTML. Its daily crawl is restricted to public sitemap URLs. Keep workspace, profile and OAuth routes out of the sitemap. The Worker also serves local documentation search at `/docs/search` and handles the standard path when managed search is off. WebMCP exposes only public setup and search tools. Workspace access stays on the hosted MCP connection with Clerk consent.

### Web Bot Auth

The [public key directory](https://eachid.dev/.well-known/http-message-signatures-directory) serves an Ed25519 JWKS. The API signs the request authority and response content digest. The Worker relays the original bytes and signature fields. The proof expires after ten minutes and the response can be cached for five.

On first use the API generates its key and stores it encrypted in `bot_signing_keys`. All replicas share this key. Include that table in backups and wrapping-key migrations. Restart replicas after restoring a signing key.

The documentation agent fetches the public blog index using the [IETF draft](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) dictionary form of `Signature-Agent`. Domain verification uses [Cloudflare's quoted-string profile](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/) for DNS lookups. Each signature covers the destination, method, path, query and agent identifier and expires after 60 seconds. The signer accepts no user-selected destination or callback.

### Website password changes and recovery

Use [EachID Accounts](skills/eachid-accounts/SKILL.md) in the local browser. Confirm the service and login first. For a saved account, `request_password_change` creates a 15-minute review for the owner. After strict session verification, the owner can authorize one replacement by the same OAuth client within the next 15 minutes. They can revoke it until used. `get_password_change` checks its status.

For recovery, request the reset on the official site. `find_recovery_email` checks recent headers for a matching sender domain and reset subject. It leaves the body encrypted and unread. The owner verifies the destination and completes the reset privately. Once the service accepts the new password, `update_password` can save it through a protected tool input. Keep passwords and reset tokens out of transcripts and logs.

For private entry, use **Manage password** in Vault. Session clients can read the current `revision` via `GET /v1/vault` and send `PATCH /v1/vault/{id}/password` with `revision`, `reason` (`change` or `recovery`) and `password` using a recently verified administrator session. Replacements preserve the username, cancel queued sign-ins and reject stale revisions or active sign-ins. See [password changes and recovery](https://eachid.dev/docs#password-changes-and-recovery).

## Publishing skill updates

Both SKILL.md files share one release. Edit their instructions, then run `bun skills/release.ts 1.0.1 "Describe the change"` with a higher semantic version. Commit the two files and `skills/releases.json` together. The build checks the version and SHA-256 of each file before publishing. The web manifest and the MCP `skill_versions` topic use the same release record. Use a new version for corrections, including reversions.

The client checks the exact bytes locally. A known prior digest permits a backup and replacement only with user authorization. Unknown copies are preserved. The standard setup prompt remains the only entry point users need.

## Browser tasks and login benchmark

`/benchmark` is public. Its form stays locked until an EachID agent requests an exercise. Use the returned exercise URL and ask the agent for results. Set inbox defaults under Agents. The default Local plan needs no provider keys. `provision_inboxes` returns one result per requested mailbox, with a maximum of 25 per API call. A swarm can make independent requests. Preserve the UUID across retries. Automatic naming is on by default.

An exercise grant covers one test account for up to 15 minutes. Signup delivers a five-minute code directly into the encrypted inbox. Sign-out invalidates the grant. Local sign-in opens a fresh exercise authorization without terminating the user's Clerk session. Cloud opens a second disposable browser. Test passwords are hashed and excluded from Vault. Use a unique disposable password.

Cloud is off unless the API has both sealed `OPENAI_API_KEY` and `BROWSER_USE_API_KEY`, a verified `CLOUD_OWNER_CLERK_USER_ID`, and `CLOUD_BROWSER_ENABLED=true`. Keep this switch off in development and CI. Configure `FRONTEND_ORIGIN=https://eachid.dev` for production. Never put provider keys in public build variables. The OpenAI project key needs Responses write access only. Browser Use receives its own key. Set `CLOUD_BROWSER_CONCURRENCY` from 1 to 10 (default 10 across all workers) and `BROWSER_PROXY_COUNTRY` to a supported two-letter country (default us). Only include expressly permitted testing origins in `AUTHORIZED_TEST_ORIGINS`, a comma-separated list for provider challenge support. Cloud stops on challenges that require private input. Use Local for those sites.

Cloud includes the owner and any explicitly authorized `CLOUD_ADDITIONAL_CLERK_USER_IDS` (comma-separated). These accounts bypass billing. Leave the list empty unless granting complimentary access.

For the $9 monthly Cloud plan, seal `WHOP_API_KEY` on the API service. The EachID account key needs only `member:basic:read` and `member:email:read`. The company, product and monthly variant are pinned in `apps/api/src/whop.ts`. In the personal workspace, Check subscription looks up the verified primary Clerk email on Whop. An exact match on the active plan links the Whop user to one workspace. Recheck after checkout. EachID verifies access again before browser execution. Missing credentials disable checkout and paid access. Local and complimentary access remain independent.

Each personal account gets one active Cloud task across all agents and inboxes. The next eligible approval starts when a slot opens. Existing site restrictions still apply. If browser shutdown is uncertain, the slot stays reserved until shutdown is confirmed or the provider timeout passes. Queued tasks have no browser charges or execution timer. Local sub-agents do not use the Cloud queue.

Only workspace approval can queue a task. MCP can propose, inspect and cancel tasks. The worker claims jobs across replicas using PostgreSQL locks. The Cloud tab lists proposals, queued tasks, active runs and completed results. A private challenge ends the task immediately and closes the browser. The maximum run time is five minutes. Interrupted jobs fail without replaying submissions. A cleanup sweep reconciles stopped session costs and expired leases. Only the benchmark reads a code automatically, using its job-specific delivery ID. Cloud signup requires a matching password submission and a confirmed Vault save. A failed run may still create a third-party account. Check before resubmitting. Use Local for external email challenges, passwordless registration and persistent sessions.

The API clears expired Local exercise hashes at startup and every minute, even with Cloud disabled. Mailbox addresses are permanent. Cleanup still redacts historical jobs for mailboxes removed by earlier releases.

Billing & usage shows metered provider costs for Cloud tasks started in the current UTC calendar month. Paid accounts receive 200 credits. Sum the model, browser and proxy spend per task and round up to the nearest cent for the credit total. Queued jobs and infrastructure failures cost no credits. Cancelled runs and site failures count for usage already incurred. Pending costs can change after reconciliation. Check the balance on approval and immediately before paid execution. Once exhausted, new paid launches stop until the first day of the next month at 00:00 UTC. There are no overage charges. Complimentary users can inspect usage without a monthly cap.

The notification bell shows the latest 15 terminal Cloud outcomes. In-app alerts poll every 30 seconds. Opt-in desktop notifications require an open workspace and browser support. The read timestamp and desktop preference are local to the user and device.

The legacy task summary aggregates the most recent 100 tasks. Cost per full login divides spend across finished Cloud benchmark attempts (including failures) by completed Cloud journeys. Model estimates use the rate version saved at run creation. Browser and proxy figures use stopped-session USD charges. Per-step shares of session charges are estimates by duration. Monitor provider billing for incomplete usage, especially after provider outages. Tests use fixtures and a disposable `TEST_DATABASE_URL` without live Cloud calls.

## Encryption and recovery

Each vault value and inbound plain-text body has an independent random AES-256-GCM data key. Native Web Crypto encrypts the value and wraps its data key with `VAULT_KEK_BASE64`, using separate random nonces. Authenticated data binds the ciphertext to the workspace, record ID, record type and key purpose. PostgreSQL contains the ciphertext, wrapped key and nonces. Labels, message subjects, address metadata and timestamps remain readable for listings.

Set the production wrapping key as a sealed Railway variable and retain a recovery copy in your organization's secret manager. A database restore needs the original wrapping key to decrypt existing rows. Replacing the variable alone makes those rows unreadable. Key rotation requires a manual migration. Pause writes, back up the database and rewrap the data keys offline with both wrapping keys. Verify reads of vault entries and mail bodies with the new key before resuming writes or retiring the old key. Clerk manages user passwords.

## Deployment and tests

To check that Codex generates one authorization request with the registered callback, set `CODEX_BIN` to the native Codex executable and run `node tests/codex-oauth.mjs` with Node 24. CI uses local discovery. Add `--live-discovery` to check public metadata. Both modes use a temporary configuration and stop before consent.

The `main` pipeline runs GitHub Actions checks before production deployment. Cloudflare serves the frontend assets and runs the inbound Email Worker. Railway hosts the Hono API and PostgreSQL. The API pre-deploy command is `bun run --cwd apps/api migrate`, the start command is `bun run --cwd apps/api start`, and the health check is `/health`. The migration runner serializes concurrent deploys with a PostgreSQL advisory lock.

```sh
bun run build
bun run check
bun run test
bun run --cwd apps/email test
bunx playwright install chromium
bun run test:browser
```

Set `TEST_DATABASE_URL` to a disposable PostgreSQL database to run the API integration suite. It applies the migrations and checks personal and legacy organization isolation, domain revocation, duplicate delivery handling, mailbox forwarding and encrypted storage. Set `CHROMIUM_PATH` to use a preinstalled browser.

## Connect a domain

The public Cloudflare PKCE client redirects to `https://eachid.dev/workspace/cloudflare`. A ten-minute approval binds the workspace, domain, zone and all four DNS records. With Zone Read and DNS Write, EachID checks the live zone, batches missing records, stops on conflicts and requests immediate token revocation. Public DNS determines activation. Local previews use manual setup. Namecheap users get Advanced DNS guidance and copyable records. Optional Entri hosted consent covers ownership only and requires `ENTRI_APPLICATION_ID` and `ENTRI_SECRET` on the API.

Pending unused domains can be deleted. Previously verified connections require the exact hostname and recent Clerk verification. Disconnecting a domain with permanent mailboxes suspends delivery, keeps the inboxes and leaves external DNS alone. Reconnect with fresh DNS proof. The database-backed monitor checks pending DNS after one minute, backs off up to daily, rechecks healthy domains every six hours and retries resolver errors after five minutes.

## History and signed email webhooks

[Inventory](https://eachid.dev/workspace?view=Inventory) lists account metadata for each mailbox, including pending, single sign-on and passwordless registrations. A database trigger links new Vault logins and promotes pending records. Removing a Vault login preserves the registration. See [the inventory guide](https://eachid.dev/docs#account-inventory).

History shows workspace activity, including the MCP tool, client ID and affected inbox when available. Configure signed, retryable HTTPS notifications under History → Webhooks. The API queues events transactionally on inbound delivery. Use **Send test** to check a receiver with a signed `webhook.test` event. The receiver must verify the signature on the raw request and deduplicate event IDs. See [the webhook guide](https://eachid.dev/docs#email-webhooks).

## Client packages

Build the standalone TypeScript client with `bun run --cwd packages/sdk build`, then install the generated `packages/sdk/dist` directory in your consumer. Pass a fresh token provider to `new EachID(getToken)`. Install Python with `python -m pip install ./packages/python` and use `from eachid import EachID`. Both clients cover mail, permanent inboxes, Inventory, Vault, domains, Cloud, history and webhook verification. Registry publishing is separate.

## Public Markdown

The web build generates homepage, pricing, benchmark, privacy and terms Markdown from prerendered HTML. Edit the route components and run `bun run build` to refresh them. The developer guide renders from its Markdown source. Blog posts, API references and versioned skill downloads use their own generators.

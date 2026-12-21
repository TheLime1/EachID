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

For Outlook and Hotmail use the provider’s forwarding settings in the local browser. Check for existing rules first, then test delivery in EachID.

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
| `apps/web` and `apps/api` | For dashboard key management, set the same server-only `DASHBOARD_SECRET` in both apps. Generate a separate random value of at least 32 bytes. The local Vite proxy only forwards it to a loopback API. In production set it on the Railway API and as the GitHub Actions secret of the same name before deploying the frontend Worker. Never prefix this secret with `VITE_`. |
| `apps/api` | `DATABASE_URL` for the development database, `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the same instance, and `CLERK_AUTHORIZED_PARTIES=http://localhost:3000`. The authorized parties are a comma-separated list of exact frontend origins. |
| `apps/api` | `VAULT_KEK_BASE64` containing 32 cryptographically random bytes encoded as standard base64 and `EMAIL_INGEST_SECRET` containing a separate random bearer credential of at least 32 characters. |
| `apps/api` (optional) | `PORT` defaults to 3100. Set `FRONTEND_ORIGIN` to an origin in `CLERK_AUTHORIZED_PARTIES` to redirect requests for the three frontend paths. |
| `apps/email` on Cloudflare | Bind `EMAIL_API_ORIGIN` to the trusted HTTPS API origin and `EMAIL_INGEST_SECRET` to the same delivery credential configured on the API. |

**Database reset warning.** Migration `0022_client_vault` deletes all existing Vault credentials, standalone secrets and Vault API keys. It is intended for prelaunch databases with disposable records. Confirm the target database and stop the old API and Cloud workers before applying it or deploying the API.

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

Use [EachID Accounts](skills/eachid-accounts/SKILL.md) for website signup, email verification, sign-in and linking accounts. Install it as `eachid-accounts` or call `get_documentation` with topic `accounts`. The assistant can use your local browser, check authorized mail and manage account metadata. Enter passwords privately and save them in the dashboard. See [example prompts](https://eachid.dev/docs#website-accounts).

For manual configuration, follow [Codex setup](https://eachid.dev/docs#codex-setup) or the [client guide](https://eachid.dev/docs#harness-setup). Review the five workspace permissions in the browser and verify access with `list_identities`. Each tool checks its own scope. The [server card](https://api.eachid.dev/.well-known/mcp/server-card.json) publishes the schemas.

For a new deployment, register the full endpoint in Clerk under Agents → MCP servers. Enable audience claims, PKCE and Client ID Metadata Documents (CIMD). Prefer published identities such as the [Codex client identity](https://chatgpt.com/oauth/codex/client.json). Production also publishes dynamic client registration for clients without CIMD under OAuth applications → Settings. This opens public client registration and forces consent for all OAuth flows. Include all five custom OAuth scopes in the allowed and default scopes for dynamic clients. Keep S256 and exact audience checks enabled. See [harness setup](https://eachid.dev/docs#harness-setup) for clients that need a challenge on initialization.

| Scope | Tools |
| --- | --- |
| `inboxes:read` | list_identities, get_forwarding_setup, get_browser_task |
| `mail:read` | list_messages, wait_for_email, search_messages, read_message, get_otp, get_verification_link |
| `inboxes:write` | create_agent, update_agent, provision_inboxes, request_browser_task, cancel_browser_task |
| `domains:write` | prepare_domain, verify_domain |
| `vault:save` | list_vault_accounts, check_account_mailboxes, get_account_status, record_account |
| `inboxes:read` and `vault:save` | resolve_account_context |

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

Confirm the service and login in your local browser. Complete any reset privately on the official site. Once the service accepts the new password, use **Manage password** in Vault or `updatePassword` in the unlocked TypeScript SDK. Keep passwords, reset tokens and the local Vault key out of agent prompts and logs.

With a recently verified administrator session, the client fetches the encrypted login, decrypts it locally, preserves the username and encrypts the replacement for the next revision. `PATCH /v1/vault/{id}/password` receives the current `revision`, `reason` (`change` or `recovery`) and `sealed` envelope. Refresh the record after a revision conflict. See [password changes and recovery](https://eachid.dev/docs#password-changes-and-recovery).

## Publishing skill updates

Both SKILL.md files share one release. Edit their instructions, then run `bun skills/release.ts 1.0.1 "Describe the change"` with a higher semantic version. Commit the two files and `skills/releases.json` together. The build checks the version and SHA-256 of each file before publishing. The web manifest and the MCP `skill_versions` topic use the same release record. Use a new version for corrections, including reversions.

The client checks the exact bytes locally. A known prior digest permits a backup and replacement only with user authorization. Unknown copies are preserved. The standard setup prompt remains the only entry point users need.

## Browser tasks and login benchmark

`/benchmark` is public. Its form stays locked until an EachID agent requests an exercise. Use the returned exercise URL and ask the agent for results. Set inbox defaults under Agents. The default Local plan needs no provider keys. `provision_inboxes` returns one result per requested mailbox, with a maximum of 25 per API call. A swarm can make independent requests. Preserve the UUID across retries. Automatic naming is on by default.

An exercise grant covers one test account for up to 15 minutes. Signup delivers a five-minute code directly into the encrypted inbox. Sign-out invalidates the grant. Local sign-in opens a fresh exercise authorization without terminating the user's Clerk session. Cloud opens a second disposable browser. Test passwords are hashed and excluded from Vault. Use a unique disposable password.

Cloud is off unless the API has both sealed `OPENAI_API_KEY` and `BROWSER_USE_API_KEY`, a verified `CLOUD_OWNER_CLERK_USER_ID`, and `CLOUD_BROWSER_ENABLED=true`. Keep this switch off in development and CI. Configure `FRONTEND_ORIGIN=https://eachid.dev` for production. Never put provider keys in public build variables. The OpenAI project key needs Responses write access only. Browser Use receives its own key. Set `CLOUD_BROWSER_CONCURRENCY` from 1 to 10 (default 10 across all workers) and `BROWSER_PROXY_COUNTRY` to a supported two-letter country (default us). Only include expressly permitted testing origins in `AUTHORIZED_TEST_ORIGINS`, a comma-separated list for provider challenge support. Cloud stops on challenges that require private input. Use Local for those sites.

Cloud includes the owner and any explicitly authorized `CLOUD_ADDITIONAL_CLERK_USER_IDS` (comma-separated). These accounts bypass billing. Leave the list empty unless granting complimentary access.

For the $9 monthly Cloud plan, seal `WHOP_API_KEY` on the API service. Subscription checks use `member:basic:read` and `member:email:read`. The optional `payment:basic:read` permission lets Billing show the last four digits of the card used on the latest paid invoice. Without it, members can open the billing portal. The company, product and monthly variant are pinned in `apps/api/src/whop.ts`. In the personal workspace, Check subscription looks up the verified primary Clerk email on Whop. An exact match on the active plan links the Whop user to one workspace. Recheck after checkout. EachID verifies access again before browser execution. Missing credentials disable checkout and paid access. Local and complimentary access remain independent.

Each personal account gets one active Cloud task across all agents and inboxes. The next eligible task starts when a slot opens. Existing site restrictions still apply. If browser shutdown is uncertain, the slot stays reserved until shutdown is confirmed or the provider timeout passes. Queued tasks have no browser charges or execution timer. Local sub-agents do not use the Cloud queue.

MCP setup checks all five scopes with `list_identities({ verifySetup: true })`. Cloud supports the benchmark only and requires workspace approval. Use a local browser for external signups and sign-ins. The worker claims benchmark jobs across replicas using PostgreSQL locks. The Cloud tab lists proposals, queued tasks, active runs and completed results. The maximum run time is five minutes. Interrupted jobs fail without replaying submissions. A cleanup sweep reconciles stopped session costs and expired leases. The benchmark reads a code automatically using its job-specific delivery ID.

The API clears expired Local exercise hashes at startup and every minute, even with Cloud disabled. Mailbox addresses are permanent. Cleanup still redacts historical jobs for mailboxes removed by earlier releases.

Cloud includes 200 credits per UTC month. Only successful tasks use credits. Failed and cancelled work remains in owner spend reports. Billing shows subscription details and Usage displays credits by day. Owner reporting is restricted to the configured CLOUD_OWNER_CLERK_USER_ID.

The notification bell shows the latest 15 terminal Cloud outcomes. In-app alerts poll every 30 seconds. Opt-in desktop notifications require an open workspace and browser support. The read timestamp and desktop preference are local to the user and device.

Usage is grouped by UTC start date. The owner report includes the whole account history, including complimentary and waived runs. Pending amounts may change after reconciliation.

## Encryption and recovery

The dashboard generates a random 256-bit Vault key on the user's device. Store a recovery copy in a separate password manager before completing setup. The server stores a SHA-256 key identifier and cannot recover a lost key. Treat anyone holding the key and a copy of the ciphertext as able to read the entire Vault. A Vault API token authorizes selected API calls and must stay separate from the local key.

The dashboard and TypeScript SDK encrypt usernames and passwords together with Web Crypto AES-256-GCM. Each write uses a fresh 96-bit nonce and authenticates the workspace, key ID, record ID, revision, mailbox ID and service label. Standalone values use the same protection. Service labels, timestamps, mailbox details, routing addresses, account labels and inventory usernames remain readable. Exports create plaintext files on the user's device. Protect them separately.

Upgrade clients before using the new API. Open [Vault](https://eachid.dev/workspace?view=Vault) to initialize a new key. The prelaunch reset discards previous entries. Older database backups may still contain server-decryptable data. End-to-end encryption depends on a trusted client and device.

Keep `VAULT_KEK_BASE64` as a sealed Railway variable with a separate recovery copy for encrypted mail and other server-managed data. Replacing the variable alone makes those records unreadable. For rotation, pause writes, back up the database, rewrap server-managed data keys offline with both keys and verify reads before retiring the old key. Clerk manages user authentication.

### Optional automatic password access for Codex on Windows

On a trusted PC with Bun 1.4.5 and the Codex CLI installed, run `./apps/api/local-vault/install.ps1` from PowerShell. The installer builds a standalone stdio server, registers it as `eachid_vault` in your Codex profile and adds two Start menu shortcuts. Restart Codex after installation.

1. Create or unlock your [Vault](https://eachid.dev/workspace?view=Vault). Keep a separate backup of the local key.
2. In [API & Webhooks](https://eachid.dev/workspace?view=API), choose **New key**, **Use local Codex settings**, then **Create key**. If requested, sign in again with GitHub and retry.
3. Launch **EachID Vault Setup** from Start. Paste the read-only API token and local Vault key into the hidden prompts. Never enter either into a chat. Repeat when the token expires (90 days with the preset).

This grants every Codex chat with this connector access to every saved login without per-login confirmation. The tool returns one decrypted username and password for a service per call. It excludes standalone secrets. EachID's API receives the token and service lookup, while the model receives plaintext credentials that can persist in tool history or provider logs. Untrusted content can try to trick an agent into requesting credentials. Other software running as your Windows user may also access the pairing in Windows Credential Manager.

To stop future requests, revoke the API token in the dashboard and launch **EachID Vault Forget** to remove the local pairing. Run `codex mcp remove eachid_vault` to unregister the tool. Revocation cannot erase passwords already disclosed. Change those passwords if needed.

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

[Vault](https://eachid.dev/workspace?view=Vault) lists account metadata for each mailbox, including pending, single sign-on and passwordless registrations. A database trigger links new Vault logins and promotes pending records. Removing a Vault login preserves the registration. See [the inventory guide](https://eachid.dev/docs#vault).

History shows workspace activity, including the MCP tool, client ID and affected inbox when available. Configure signed, retryable HTTPS notifications under API & Webhooks. The API queues events transactionally on inbound delivery. Use **Send test** to check a receiver with a signed `webhook.test` event. The receiver must verify the signature on the raw request and deduplicate event IDs. See [the webhook guide](https://eachid.dev/docs#email-webhooks).

## Client packages

Build the standalone TypeScript client with `bun run --cwd packages/sdk build`, then install the generated `packages/sdk/dist` directory in your consumer. Pass a fresh token provider to `new EachID(getToken)`. After setup in the dashboard, call `await client.unlockVault(secret)` with the same local Vault key before using credential methods. Supply a username or explicit Forward `loginEmail` when saving a login.

Install Python with `python -m pip install ./packages/python` and use `from eachid import EachID`. Both clients cover mail, permanent inboxes, Vault metadata, domains, benchmarks, history and webhook verification. The [Python client](packages/python/README.md) refuses plaintext credential operations locally. Use the dashboard or TypeScript SDK for encrypted credentials. Registry publishing is separate.

## Public Markdown

The web build generates homepage, pricing, benchmark, privacy and terms Markdown from prerendered HTML. Deployment publishes these files from `apps/web/dist/client/` and bundles the generated pages used by search from that same build. Run `bun run build` to preview the output locally. Keep generated Markdown out of Git. The developer and authentication guides are authored in `apps/web/public/`. Blog posts, API references and versioned skill downloads use their own generators.

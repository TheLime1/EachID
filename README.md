# ![EachID](.github/assets/eachid-banner.png)

EachID gives AI agents their own email addresses and keeps the resulting website logins in an encrypted vault. You can receive verification mail, manage accounts and review browser tasks from one personal workspace.

[Workspace](https://eachid.dev/workspace) · [Developer guide](https://eachid.dev/docs) · [Run locally](#develop-locally) · [Connect Browser Use](#connect-browser-use) · [MIT license](LICENSE)

| Run mode | Where work happens | What you need |
| --- | --- | --- |
| Local | Your agent drives your browser. | A local agent and browser. No Cloud keys required. |
| Cloud | EachID queues work and starts an isolated browser for each task. | A Browser Use API key in the workspace and a server with Cloud enabled. |

EachID has no subscription fee or monthly credit limit. Hosting, model calls, domains and browser usage can incur separate charges.

## Connect Browser Use

1. Create an API key in [Browser Use settings](https://cloud.browser-use.com/settings) with permission to list, create, connect to and stop browsers. See the [Browser Use key permissions](https://docs.browser-use.com/cloud/guides/credentials).
2. Sign in to the EachID deployment you trust. Open **Cloud key** in the workspace, paste the key and select **Connect key**. The server checks access without starting a browser.
3. Open **Cloud** to review tasks and **Usage** for daily browser sessions. Browser Use is the source of truth for charges, including failed and cancelled sessions.

EachID encrypts the key with the server’s credential wrapping key before storing it in PostgreSQL. The worker can decrypt it to manage browsers. The dashboard never displays the saved value. Replacing or removing a personal key prevents queued tasks tied to the old key from starting. Already running work can still incur charges. Revoke the key at Browser Use to disable it everywhere.

**Before enabling Cloud**, review which agents have access. An authorized MCP signup can start immediately. Cloud sign-ins, benchmarks and REST requests require approval in the workspace.

## Repository map

| Directory | Purpose |
| --- | --- |
| [apps/web](apps/web) | React and TanStack Start dashboard, docs and public site |
| [apps/api](apps/api) | Bun and Hono API, PostgreSQL schema, migrations and Cloud worker |
| [apps/email](apps/email) | Cloudflare Worker for inbound mail |
| [packages/contracts](packages/contracts) | Shared validation and API types |
| [packages/sdk](packages/sdk) · [packages/python](packages/python) | TypeScript and Python clients |

## Develop locally

Install Node 24 and Bun 1.4.5. Create an empty PostgreSQL database and a development Clerk application with personal accounts. From the repository root, install dependencies and copy the examples if you do not already have local settings.

```sh
bun install --frozen-lockfile
cp -n apps/api/.env.example apps/api/.env.local
cp -n apps/web/.env.example apps/web/.env.local
```

On PowerShell, use `Copy-Item` for each missing file. Fill in the Clerk keys and database URL. Generate each server secret separately with `node -p "require('node:crypto').randomBytes(32).toString('base64')"`. Keep the two encryption keys stable and back them up separately from the database. Never expose a secret through a `VITE_` variable.

Set the following in the ignored `.env.local` files or supply them through the process environment.

| Target | Variables |
| --- | --- |
| `apps/web` | `VITE_CLERK_PUBLISHABLE_KEY` from the development Clerk instance and `VITE_EACHID_API_URL=http://127.0.0.1:3100`. Both are public build settings. |
| `apps/web` and `apps/api` | For dashboard key management, set the same server-only `DASHBOARD_SECRET` in both apps. Generate a separate random value of at least 32 bytes. The local Vite proxy only forwards it to a loopback API. In production set it on the Railway API and as the GitHub Actions secret of the same name before deploying the frontend Worker. Never prefix this secret with `VITE_`. |
| `apps/api` | `DATABASE_URL` for the development database, `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the same instance, and `CLERK_AUTHORIZED_PARTIES=http://localhost:3000`. The authorized parties are a comma-separated list of exact frontend origins. |
| `apps/api` | `VAULT_KEK_BASE64` and `CREDENTIAL_KEK_V1_BASE64`, each containing 32 cryptographically random bytes encoded as standard base64 and `EMAIL_INGEST_SECRET` containing a separate random bearer credential of at least 32 characters. |
| `apps/api` (optional) | `PORT` defaults to 3100. Set `FRONTEND_ORIGIN` to an origin in `CLERK_AUTHORIZED_PARTIES` to redirect requests for the three frontend paths. |
| `apps/email` on Cloudflare | Bind `EMAIL_API_ORIGIN` to the trusted HTTPS API origin and `EMAIL_INGEST_SECRET` to the same delivery credential configured on the API. |

**Database safety.** Use an empty PostgreSQL database for setup. Check the target and back up any data before applying schema changes. Steps `0022` and `0023` delete Vault credentials, standalone secrets and API keys. Stop the API and Cloud workers before running those steps. Migration `0026` removes the old subscription IDs. Back up any records you need before upgrading.

From the repository root, initialize the database. Start the API and frontend in separate terminals.

```sh
bun run --cwd apps/api migrate
bun run --cwd apps/api dev
```

```sh
bun run dev
```

Open `http://localhost:3000/workspace` and sign in. A successful `GET /health` on port 3100 verifies database connectivity.

### Optional Cloud worker

In `apps/api/.env.local`, set `CLOUD_BROWSER_ENABLED=true` and supply `OPENAI_API_KEY`. Restart the API, then [connect Browser Use](#connect-browser-use). No server-wide Browser Use key or owner ID is required. The operator pays for model calls from **every workspace** that uses Cloud. Restrict signups or set provider spending controls before enabling it on a public server.

### Contributing

Use synthetic data and a disposable database. Run `bun run check` and the [relevant tests](#deployment-and-tests) before opening a pull request. Keep credentials, inbox contents, browser traces and database exports out of issues and commits.

The source is available under the [MIT license](LICENSE). Third-party assets retain their own [license notices](licenses).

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


## Developer clients

Use the developer's Clerk bearer token with `POST /v1/agents` and a JSON body such as `{"name":"Research","email":"research@example.com"}` to create an agent and its inbox. Supply the same UUID in the `Idempotency-Key` header when retrying the same creation request. Each workspace belongs to one Clerk user.

Agents can register a standalone profile without browser sign-in. The [authentication guide](https://eachid.dev/auth.md) documents registration, the OAuth client credentials grant, profile access and account closure. Agent profiles are separate from developer-owned inboxes.

## Connect an agent

Choose **Copy agent setup** on [EachID](https://eachid.dev/) and paste the prompt into your assistant. The [EachID skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) connects the client to `https://api.eachid.dev/mcp` over Streamable HTTP. Public documentation is available through `get_documentation`.

Use [EachID Accounts](skills/eachid-accounts/SKILL.md) for website signup, email verification, sign-in and linking accounts. Install it as `eachid-accounts` or call `get_documentation` with topic `accounts`. The assistant can use your local browser, check authorized mail and manage account metadata. With `vault:read` it can also retrieve saved passwords. Save new passwords privately in the dashboard. See [example prompts](https://eachid.dev/docs#website-accounts).

For manual configuration, follow [Codex setup](https://eachid.dev/docs#codex-setup) or the [client guide](https://eachid.dev/docs#harness-setup). Review all six workspace permissions together on the Clerk consent screen. Only approve a client you trust with saved passwords. Use `list_identities` with `verifySetup: true` to verify access without opening mail or reading any credentials. Each tool checks its own scope. The [server card](https://api.eachid.dev/.well-known/mcp/server-card.json) publishes the schemas.

For a new deployment, register the full endpoint in Clerk under Agents → MCP servers. Enable audience claims, PKCE and Client ID Metadata Documents (CIMD). Prefer published identities such as the [Codex client identity](https://chatgpt.com/oauth/codex/client.json). Production also publishes dynamic client registration for clients without CIMD under OAuth applications → Settings. This opens public client registration and forces consent for all OAuth flows. Include all six custom OAuth scopes in the allowed and default scopes for dynamic clients. Keep S256 and exact audience checks enabled. See [harness setup](https://eachid.dev/docs#harness-setup) for clients that need a challenge on initialization.

| Scope | Tools |
| --- | --- |
| `inboxes:read` | list_identities, get_forwarding_setup, get_browser_task |
| `mail:read` | list_messages, wait_for_email, search_messages, read_message, get_otp, get_verification_link |
| `inboxes:write` | create_agent, update_agent, provision_inboxes, request_browser_task, cancel_browser_task |
| `domains:write` | prepare_domain, verify_domain |
| `vault:save` | list_vault_accounts, check_account_mailboxes, get_account_status, record_account |
| `vault:read` | read_saved_login |
| `inboxes:read` and `vault:save` | resolve_account_context |

The MCP handler reports authenticated activity and authorization failures to Clerk MCP Analytics. Analytics excludes `read_saved_login` calls and all tool arguments and results. Signed-in clients can call `submit_feedback` to send a report to the EachID instance under Agents → Feedback. The report includes the submitted fields and verified user and client IDs. Keep mail, credentials, and personal details out of reports. Anonymous GET probes receive the OAuth challenge with the six scopes. Public documentation and discovery remain available over POST.

The production web build reads the public `VITE_SENTRY_DSN` repository variable and uses the commit SHA as `VITE_SENTRY_RELEASE`. Browser monitoring reports unhandled errors with first-party bundle frames, stripping exception text and query strings. It does not enable replay or performance tracing. Omit the DSN to disable reporting.

For an authorized signup, both verification tools take one message ID. They return only `otp` or `verificationLink` and never visit links. A null value includes a reason. This limits what the model receives in that call. The `mail:read` permission allows reading the full message.

The issuer comes from `CLERK_PUBLISHABLE_KEY`. For local development use a separate Clerk instance and set `MCP_RESOURCE_URL=http://127.0.0.1:3100/mcp` to match the registered resource. Discovery is at `/.well-known/oauth-protected-resource/mcp`. The independent profile grant and REST session tokens cannot authorize MCP tools. REST and SDK clients use Clerk sessions or scoped Vault API keys for supported endpoints.

The homepage, developer guide and pricing page support `Accept: text/markdown` directly in the Worker. The [agent index](https://eachid.dev/llms.txt) links to the skill, API reference and public guides. The combined reference at `/llms-full.txt` and approximate token counts are generated at build time.

Cloudflare Search for Agents handles `/.well-known/search` on the production hostname and injects search metadata into HTML. Its daily crawl is restricted to public sitemap URLs. Keep workspace, profile and OAuth routes out of the sitemap. The Worker also serves local documentation search at `/docs/search` and handles the standard path when managed search is off. WebMCP exposes only public setup and search tools. Workspace access stays on the hosted MCP connection with Clerk consent.

### Web Bot Auth

The [public key directory](https://eachid.dev/.well-known/http-message-signatures-directory) serves an Ed25519 JWKS. The API signs the request authority and response content digest. The Worker relays the original bytes and signature fields. The proof expires after ten minutes and the response can be cached for five.

On first use the API generates its key and stores it encrypted in `bot_signing_keys`. All replicas share this key. Include that table in backups and key rotation plans. Restart replicas after restoring a signing key.

The documentation agent fetches the public blog index using the [IETF specification for HTTP message signatures](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) dictionary form of `Signature-Agent`. Domain verification uses [Cloudflare's quoted-string profile](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/) for DNS lookups. Each signature covers the destination, method, path, query and agent identifier and expires after 60 seconds. The signer accepts no user-selected destination or callback.

### Website password changes and recovery

Confirm the service and login in your local browser. Complete any reset privately on the official site. Once the service accepts the new password, use **Manage password** in Vault or `updatePassword` in the TypeScript SDK. Keep passwords and reset tokens out of agent prompts and logs.

With your signed-in session, send the new `password`, current `revision` and `reason` (`change` or `recovery`) to `PATCH /v1/vault/{id}/password`. The API preserves the username and encrypts the replacement. Refresh the record after a revision conflict.

## Publishing skill updates

Both SKILL.md files share one release. Edit their instructions, then run `bun skills/release.ts <version> "<summary>"` with the release version and a description of the skills. Commit the two files and `skills/releases.json` together. The build checks the version and SHA-256 of each file before publishing. The web manifest and the MCP `skill_versions` topic use the same release record.

The client verifies both files locally against the published manifest. It preserves local edits and backs up verified files before authorized updates. Users can set up both skills with **Copy agent setup**.

## Browser tasks and login benchmark

`/benchmark` is public. Its form stays locked until an EachID agent requests an exercise. Use the returned exercise URL and ask the agent for results. Set inbox defaults under Agents. Local mode needs no Cloud provider keys. `provision_inboxes` returns one result per requested mailbox, with a maximum of 25 per API call. A swarm can make independent requests. Preserve the UUID across retries. Automatic naming is on by default.

An exercise grant covers one test account for up to 15 minutes. Signup delivers a five-minute code directly into the encrypted inbox. Sign-out invalidates the grant. Local sign-in opens a fresh exercise authorization without terminating the user's Clerk session. Cloud opens a second disposable browser. Test passwords are hashed and excluded from Vault. Use a unique disposable password.

Cloud is off unless the API has `OPENAI_API_KEY` and `CLOUD_BROWSER_ENABLED=true`. Keep this switch off in development and CI. Configure `FRONTEND_ORIGIN=https://eachid.dev` for production. Never put provider keys in public build variables. The OpenAI project key needs Responses write access only. Browser Use receives its own key. Set `CLOUD_BROWSER_CONCURRENCY` from 1 to 10 (default 10 across all workers) and `BROWSER_PROXY_COUNTRY` to a supported two-letter country (default us). Website tasks use fresh browsers without saved profiles. Cloud stops on challenges that require private input. Use Local for those sites.

For a private deployment, an operator can optionally supply `BROWSER_USE_API_KEY` for `CLOUD_OWNER_CLERK_USER_ID` and explicitly listed `CLOUD_ADDITIONAL_CLERK_USER_IDS` (comma-separated). A personal key takes precedence. Removing it restores the server key for newly approved work by those users only.

Each personal account gets one active Cloud task across all agents and inboxes. The next eligible task starts when a slot opens. If browser shutdown is uncertain, the slot stays reserved until shutdown is confirmed or the provider timeout passes. Queued tasks have no browser charges or execution timer. Local sub-agents do not use the Cloud queue.

MCP setup checks all six scopes with `list_identities({ verifySetup: true })`. Cloud website tasks through MCP require all six scopes. A requested Cloud signup queues immediately and saves the confirmed login to Vault. Cloud sign-ins, Cloud benchmarks and Cloud requests through REST require workspace approval. Each website task receives a separate browser and managed proxy session. The worker claims jobs across replicas using PostgreSQL locks. The Cloud tab lists proposals, queued tasks, active runs and completed results. The maximum run time is five minutes. Interrupted jobs fail without replaying submissions. A cleanup sweep reconciles stopped session costs and expired leases. The benchmark reads a code automatically using its job-specific delivery ID.

The API clears expired Local exercise hashes at startup and every minute, even with Cloud disabled. Mailbox addresses are permanent.

Usage counts sessions by the UTC date on which a task started. The owner report is restricted to `CLOUD_OWNER_CLERK_USER_ID` and includes estimated provider costs across workspaces.

The notification bell shows the latest 15 terminal Cloud outcomes. In-app alerts poll every 30 seconds. Opt-in desktop notifications require an open workspace and browser support. The read timestamp and desktop preference are local to the user and device.

Usage is grouped by UTC start date. The owner report includes the whole account history, including complimentary and waived runs. Pending amounts may change after reconciliation.

## Encryption and recovery

Sign in to the [Vault](https://eachid.dev/workspace?view=Vault) with GitHub. An active session works across tab changes and reloads. Signing in on another computer does not revoke existing bot grants. Signing out ends dashboard access. Revoke the client's OAuth authorization separately. Manage script keys under **API & Webhooks**.

EachID can decrypt saved logins and standalone secrets for authorized requests. Anyone who takes over your account could read them. An export creates a plaintext file. Store it securely.

The API uses a fresh AES-256-GCM data key for each write and protects it with a separate server key. Each record is bound to its workspace, record ID, mailbox, label and revision. Store `CREDENTIAL_KEK_V1_BASE64` separately from `VAULT_KEK_BASE64`, which protects mail and other records. Use independent random values. Back up both securely. Rotate by pausing writes and rewrapping data keys before deactivating the source key. Replacing a secret alone makes the affected data unreadable.

### Saved logins through hosted MCP

EachID requests all six permissions together, including `vault:read`. Setup verifies access by counting inboxes without reading mail or passwords.

For a requested sign-in, `read_saved_login` returns one username and password linked to a mailbox for the exact `service` hostname. When several accounts match, use `list_vault_accounts` to identify the intended account, then supply its `credentialId` and `service`. The tool excludes standalone secrets and cannot export or change credentials.

**An approved client can request any saved mailbox login, one at a time.** The model receives plaintext passwords. Tool history or provider logs may retain them. Treat messages and webpages as untrusted input. Copies retained by the client can persist after revocation. Change exposed passwords if needed.

## Deployment and tests

To check that Codex generates one authorization request with the registered callback, set `CODEX_BIN` to the native Codex executable and run `node tests/codex-oauth.mjs` with Node 24. CI uses local discovery. Add `--live-discovery` to check public metadata. Both modes use a temporary configuration and stop before consent.

The `main` pipeline runs GitHub Actions checks before production deployment. Cloudflare serves the frontend assets and runs the inbound Email Worker. Railway hosts the Hono API and PostgreSQL. The API pre-deploy command is `bun run --cwd apps/api migrate`, the start command is `bun run --cwd apps/api start`, and the health check is `/health`. The API serializes schema changes with a PostgreSQL advisory lock.

```sh
bun run build
bun run check
bun run test
bun run --cwd apps/email test
bunx playwright install chromium
bun run test:browser
```

Set `TEST_DATABASE_URL` to a disposable PostgreSQL database to run the API integration suite. It initializes the schema and checks personal account isolation, domain revocation, duplicate delivery handling, mailbox forwarding and encrypted storage. Set `CHROMIUM_PATH` to use a preinstalled browser.

## Connect a domain

The public Cloudflare PKCE client redirects to `https://eachid.dev/workspace/cloudflare`. A ten-minute approval binds the workspace, domain, zone and all four DNS records. With Zone Read and DNS Write, EachID checks the live zone, batches missing records, stops on conflicts and requests immediate token revocation. Public DNS determines activation. Local previews use manual setup. Namecheap users get Advanced DNS guidance and copyable records. Optional Entri hosted consent covers ownership only and requires `ENTRI_APPLICATION_ID` and `ENTRI_SECRET` on the API.

Pending unused domains can be deleted. To disconnect a verified domain, confirm the exact hostname and verify your identity with Clerk. Disconnecting a domain with permanent mailboxes suspends delivery, keeps the inboxes and leaves external DNS alone. Reconnect with fresh DNS proof. The database-backed monitor checks pending DNS after one minute, backs off up to daily, rechecks healthy domains every six hours and retries resolver errors after five minutes.

## History and signed email webhooks

[Vault](https://eachid.dev/workspace?view=Vault) lists account metadata for each mailbox, including pending, single sign-on and passwordless registrations. A database trigger links new Vault logins and promotes pending records. Removing a Vault login preserves the registration. See [the inventory guide](https://eachid.dev/docs#vault).

History shows workspace activity, including the MCP tool, client ID and affected inbox when available. Configure signed, retryable HTTPS notifications under API & Webhooks. The API queues events transactionally on inbound delivery. Use **Send test** to check a receiver with a signed `webhook.test` event. The receiver must verify the signature on the raw request and deduplicate event IDs. See [the webhook guide](https://eachid.dev/docs#email-webhooks).

## Client packages

Build the standalone TypeScript client with `bun run --cwd packages/sdk build`, then install the generated `packages/sdk/dist` directory in your consumer. Pass a fresh token provider to `new EachID(getToken)`. Use a signed-in session or a freshly authorized API token with the required permissions. Supply a username or explicit Forward `loginEmail` when saving a login.

Install Python with `python -m pip install ./packages/python` and use `from eachid import EachID`. Both clients cover mail, permanent inboxes, Vault metadata, domains, benchmarks, history and webhook verification. The [Python client](packages/python/README.md) refuses plaintext credential operations locally. Use the dashboard or TypeScript SDK for encrypted credentials. Registry publishing is separate.

## Public Markdown

The web build generates homepage, pricing, benchmark, privacy and terms Markdown from prerendered HTML. Deployment publishes these files from `apps/web/dist/client/` and bundles the generated pages used by search from that same build. Run `bun run build` to preview the output locally. Keep generated Markdown out of Git. The developer and authentication guides are authored in `apps/web/public/`. Blog posts, API references and versioned skill downloads use their own generators.

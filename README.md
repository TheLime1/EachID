# EachID

Each Clerk user has a personal developer workspace. Connect a domain you control, then open **Agents** and choose a mailbox on a verified domain. New agents require a full email address in both REST and MCP. The developer can open each inbox, read incoming messages, manage custom domains and access their encrypted vault.

| Service | Address |
| --- | --- |
| Workspace | [eachid.dev/workspace](https://eachid.dev/workspace) |
| Cloudflare frontend | [Worker URL](https://eachid.eachid.workers.dev) |
| Developer guide | [Documentation and OpenAPI explorer](https://eachid.dev/docs) |
| Railway API | [Database readiness check](https://web-production-54430a4d.up.railway.app/health) · [Custom hostname](https://api.eachid.dev/health) |

The frontend uses TanStack Start and React, with prerendered pages at `/`, `/workspace` and `/docs`. The Hono API runs on Bun and stores workspace data in Railway PostgreSQL through Drizzle. Clerk manages developer sign-in and session tokens.

## Use your own inbox domain

1. Sign in to your workspace. Open **Domains** and add the exact hostname that will follow `@` in your inbox addresses. EachID issues a TXT challenge for that hostname.
2. Publish the displayed TXT name and value at the domain's authoritative DNS provider. Select **Verify DNS** after propagation. EachID checks the full record through Cloudflare DNS over HTTPS. Keep the TXT record in place. A later verification that finds no matching record clears verified status.
3. Select **Create inbox on this domain**. At the current mail provider, forward only the new address to the EachID forwarding address shown in **Agents**. Existing Cloudflare Email Routing deployments can also deliver directly to the `eachid-email` Worker.
4. Send a message to the address and open **Messages**. The Worker accepts MIME messages up to 8 MiB and forwards the envelope, subject and up to 32,768 UTF-16 code units of plain text to the API. The detail view indicates truncation. For HTML-only mail, the Worker converts the body to readable text. Raw markup and attachments are discarded. Mail to an unknown recipient or an unverified domain is rejected.

Existing managed inboxes and internal forwarding destinations use the form `agent+<uuid>@inbox.eachid.dev`. Enable Cloudflare Email Routing subaddressing and route the base recipient `agent@inbox.eachid.dev` to the `eachid-email` Worker. The Worker uses the full envelope recipient to deliver mail to the assigned inbox.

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

Use the developer's Clerk bearer token with `POST /v1/agents` and a JSON body such as `{"name":"Research","email":"research@example.com"}` to create an agent and its inbox. Supply the same UUID in the `Idempotency-Key` header when retrying the same creation request. Existing organization records keep their ownership. Legacy API callers can opt into their active Clerk organization with `X-EachID-Workspace: organization`.

Agents can register a standalone profile without browser sign-in. The [authentication guide](https://eachid.dev/auth.md) documents registration, the OAuth client credentials grant, profile access and account closure. Agent profiles are separate from developer-owned inboxes.

## Connect an agent

Follow the [Codex setup](https://eachid.dev/docs#codex-setup) to merge the client settings and let Codex discover the resource. For a new connection or to upgrade an older grant, run `codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save` before calling private tools. Discovery and OAuth challenges request all five non-delete scopes together. The server still checks each tool's scope and accepts narrower grants for authorized operations.

To check the first authorization URL, set `CODEX_BIN` to the native Codex 0.173.0-alpha.4.1 executable and run `node tests/codex-oauth.mjs` with Node 24. CI uses local discovery. Add `--live-discovery` to check public metadata after deployment. Both modes use a temporary configuration and stop before consent.

Click **Copy agent setup** on [EachID](https://eachid.dev/) and paste the prompt into an MCP client. The [skill](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) points to a single hosted Streamable HTTP server at `https://api.eachid.dev/mcp`. Read public guides with `get_documentation`. Users approve private workspace access through Clerk OAuth. The [server card](https://api.eachid.dev/.well-known/mcp/server-card.json) publishes the tool schemas.

For a new deployment, register the full endpoint in Clerk under Agents → MCP servers. Enable audience claims, PKCE and Client ID Metadata Documents (CIMD). Prefer published identities such as the [Codex client identity](https://chatgpt.com/oauth/codex/client.json). Production also publishes dynamic client registration for older clients under OAuth applications → Settings. This opens public client registration and forces consent for all OAuth flows. Allow the five custom OAuth scopes for dynamic clients. Keep S256 and exact audience checks enabled. See [harness setup](https://eachid.dev/docs#harness-setup) for clients that need a challenge on initialization.

| Scope | Tools |
| --- | --- |
| `inboxes:read` | list_identities |
| `mail:read` | list_messages, search_messages, read_message, get_otp, get_verification_link |
| `inboxes:write` | create_agent, update_agent |
| `domains:write` | prepare_domain, verify_domain |
| `vault:save` | check_account_mailboxes, save_account |

For an authorized signup, both verification tools take one message ID. They return only `otp` or `verificationLink` and never visit links. A null value includes a reason. This limits what the model receives in that call. The underlying `mail:read` permission still allows reading the full message.

The issuer comes from `CLERK_PUBLISHABLE_KEY`. For local development use a separate Clerk instance and set `MCP_RESOURCE_URL=http://127.0.0.1:3100/mcp` to match the registered resource. Discovery is at `/.well-known/oauth-protected-resource/mcp`. The independent profile grant and REST session tokens cannot authorize MCP tools. Direct REST and SDK clients still use Clerk sessions.

The homepage, developer guide and pricing page support `Accept: text/markdown` directly in the Worker. The [agent index](https://eachid.dev/llms.txt) links to the skill, API reference and public guides. The combined reference at `/llms-full.txt` and approximate token counts are generated at build time.

Cloudflare Search for Agents handles `/.well-known/search` on the production hostname and injects search metadata into HTML. Its daily crawl is restricted to public sitemap URLs. Keep workspace, profile and OAuth routes out of the sitemap. The Worker also serves local documentation search at `/docs/search` and handles the standard path when managed search is off. WebMCP exposes only public setup and search tools. Workspace access stays on the hosted MCP connection with Clerk consent.

### Web Bot Auth

The [public key directory](https://eachid.dev/.well-known/http-message-signatures-directory) serves an Ed25519 JWKS. The API signs the request authority and response content digest. The Worker relays the original bytes and signature fields. The proof expires after ten minutes and the response can be cached for five.

On first use the API generates its key and stores it encrypted in `bot_signing_keys`. All replicas share this key. Include that table in backups and wrapping-key migrations. Restart replicas after restoring a signing key.

The documentation agent fetches the public blog index using the [IETF draft](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol-01) dictionary form of `Signature-Agent`. Domain verification uses [Cloudflare's quoted-string profile](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/) for DNS lookups. Each signature covers the destination, method, path, query and agent identifier and expires after 60 seconds. The signer accepts no user-selected destination or callback.

### TODO for agent-owned accounts

- [ ] Support password changes for accounts the agent owns, with the user's authorization and secure credential storage.
- [ ] Add a forgotten-password flow when the password is lost or rejected. Confirm the intended service and account before requesting recovery. Keep passwords and reset tokens out of transcripts and logs.

## Encryption and recovery

Each vault value and inbound plain-text body has an independent random AES-256-GCM data key. Native Web Crypto encrypts the value and wraps its data key with `VAULT_KEK_BASE64`, using separate random nonces. Authenticated data binds the ciphertext to the workspace, record ID, record type and key purpose. PostgreSQL contains the ciphertext, wrapped key and nonces. Labels, message subjects, address metadata and timestamps remain readable for listings.

Set the production wrapping key as a sealed Railway variable and retain a recovery copy in your organization's secret manager. A database restore needs the original wrapping key to decrypt existing rows. Replacing the variable alone makes those rows unreadable. For planned rotation, pause writes, back up the database, and use an offline rewrapping migration that has both keys. Verify reads of vault entries and mail bodies with the new key before resuming writes or retiring the old key. This release has no automated rewrapping command. Clerk manages user passwords.

## Deployment and tests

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

Bring-your-own DNS uses the customer's existing provider and a TXT record. Customers using Cloudflare can authorize the public PKCE client on eachid.dev. Its exact redirect URI is `https://eachid.dev/workspace/cloudflare`. The API binds a ten-minute approval to one workspace, domain and TXT challenge. It uses Zone Read and DNS Write, requests token revocation after the write attempt, and leaves ownership verification to the public DNS check. Local previews use manual setup. Namecheap users get a direct link to Advanced DNS and copyable fields. Optional Entri hosted consent requires `ENTRI_APPLICATION_ID` and `ENTRI_SECRET` on the API.

Use `DELETE /v1/domains/{id}` to remove a pending or unused customer-connected domain. The workspace administrator must remove linked mailboxes separately. The operation leaves external DNS unchanged.

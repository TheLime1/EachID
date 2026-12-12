# Inbound email

The Worker preserves recognizable HTTPS signup links from HTML buttons in the encrypted plain-text body. When a multipart message has a plain-text alternative, it keeps that text and fills in missing verification links from the HTML. It never requests those URLs. Older messages can only provide links that were stored at delivery.

`eachid-email` receives Cloudflare Email Routing events. It sends the SMTP envelope sender and recipient, decoded subject, and up to 32,768 UTF-16 code units of plain text to the EachID API over HTTPS. The API accepts mail for registered inboxes on verified workspace domains and encrypts the stored body. Longer text carries a truncation flag. HTML-only mail is converted to readable text before encryption. Attachments and HTML are excluded from storage. The incoming MIME size limit is 8 MiB.

## Connect a domain

1. In **Workspace → Domains**, add the domain. API clients can call `POST /v1/domains` with `{"name":"mail.example.com"}` and then `GET /v1/domains/<id>/setup`. The API discovers the authoritative DNS zone and its nameservers.
2. Publish the workspace's TXT value in the DNS provider shown. In a zone editor that automatically appends the zone name, use `record.host`. For example, a domain of `mail.example.com` in the zone `example.com` uses `_eachid.mail`. A separately delegated zone `mail.example.com` uses `_eachid`. The full DNS owner is always `record.name`.
3. Select **Verify DNS** or call `POST /v1/domains/<id>/verify`. Keep the TXT record published. A resolver that recently cached a missing record can take time to see the new value.
4. Create the custom inbox with `POST /v1/identities`. Configure an individual forward at the domain's current mail provider from the new identity's email to its unique `forwardingAddress`. At Namecheap, domains already using its Email Forwarding service can use **Domain → Redirect Email → Add Forwarder**. Preserve other recipient rules and MX records. EachID labels delivered messages with the custom recipient address and checks its workspace's domain verification on receipt. [Namecheap email forwarding](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/)

If the routing zone and the EachID Worker already share a Cloudflare account, an existing **Send to a Worker** rule can also deliver directly to a verified custom recipient. [Cloudflare routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/)

### Optional hosted DNS setup

Configure `ENTRI_APPLICATION_ID` and `ENTRI_SECRET` on the Railway API to enable hosted TXT setup with an Entri Connect account using its standard sharing-link domain. Workspace administrators can then call `POST /v1/domains/<id>/connect` to obtain a short-lived provider flow. The API binds its server-issued JWT to the discovered zone, the Connect product, and one existing workspace TXT challenge. After the DNS administrator approves the record in that flow, verify it through EachID. Manual TXT setup is available independently. [Entri JWT configuration](https://developers.entri.com/connect/configuration#token-creation-jwt) · [Entri shared links](https://developers.entri.com/connect/shared-links)

Managed inboxes use `agent+<uuid>@inbox.eachid.dev`. Enable subaddressing in Cloudflare Email Routing and create one literal `agent@inbox.eachid.dev` rule targeting the `eachid-email` Worker. The original envelope retains the UUID. The API accepts it only when it belongs to a provisioned inbox. [Cloudflare subaddressing](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#subaddressing)

## Deployment

From the repository root, `bun run --cwd apps/email build` bundles the Worker. `bun run --cwd apps/email deploy` builds and deploys using the Cloudflare CLI. Production CI needs `CLOUDFLARE_ACCOUNT_ID` and a Worker deployment token. Supply the `EMAIL_API_ORIGIN` and `EMAIL_INGEST_SECRET` bindings on the initial deploy with `--secrets-file <path>`. The secret must match the Railway backend's ingest credential. Use an HTTPS origin without a path. Domain-specific Email Routing rules are managed separately from deployment.

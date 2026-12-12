# Inbound email

The Worker preserves recognizable HTTPS signup links from HTML buttons in the encrypted plain-text body. When a multipart message has a plain-text alternative, it keeps that text and fills in missing verification links from the HTML. It never requests those URLs. Older messages can only provide links that were stored at delivery.

`eachid-email` receives Cloudflare Email Routing events. It sends the SMTP envelope sender and recipient, decoded subject, and up to 32,768 UTF-16 code units of plain text to the EachID API over HTTPS. The API accepts mail for registered inboxes on verified workspace domains and encrypts the stored body. Longer text carries a truncation flag. HTML-only mail is converted to readable text before encryption. Attachments and HTML are excluded from storage. The incoming MIME size limit is 8 MiB.

## Connect a domain

1. In **Workspace → Domains**, add the domain. API clients can call `POST /v1/domains` with `{"name":"mail.example.com"}` and then `GET /v1/domains/<id>/setup`. The API discovers the authoritative DNS zone and its nameservers.
2. Publish the workspace's TXT value in the DNS provider shown. In a zone editor that automatically appends the zone name, use `record.host`. For example, a domain of `mail.example.com` in the zone `example.com` uses `_eachid.mail`. A separately delegated zone `mail.example.com` uses `_eachid`. The full DNS owner is always `record.name`.
3. Add the routing TXT verbatim and the two MX records from `routing.records`. [Forward Email](https://forwardemail.net/en/faq) handles all mail for the exact hostname. Use a dedicated subdomain to preserve other mail. Keep unrelated DNS records intact.
4. Select **Verify DNS** or call `POST /v1/domains/<id>/verify`. Wait for both verification timestamps. Create any number of mailboxes on that hostname with no further provider configuration.

The public routing key binds the incoming envelope to a domain. Mailbox selection never depends on To or Cc headers. Unknown recipients are rejected.

### Optional hosted DNS setup

Configure `ENTRI_APPLICATION_ID` and `ENTRI_SECRET` on the Railway API to enable hosted TXT setup with an Entri Connect account using its standard sharing-link domain. Workspace administrators can then call `POST /v1/domains/<id>/connect` to obtain a short-lived provider flow. The API binds its server-issued JWT to the discovered zone, the Connect product, and one existing workspace TXT challenge. After the DNS administrator approves the record in that flow, verify it through EachID. Manual TXT setup is available independently. [Entri JWT configuration](https://developers.entri.com/connect/configuration#token-creation-jwt) · [Entri shared links](https://developers.entri.com/connect/shared-links)

Enable Cloudflare Email Routing subaddressing and route `agent@inbox.eachid.dev` to the Worker. The envelope carries `agent+<route-key>-<mailbox>@inbox.eachid.dev`. [Cloudflare subaddressing](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#subaddressing)

## Deployment

From the repository root, `bun run --cwd apps/email build` bundles the Worker. `bun run --cwd apps/email deploy` builds and deploys using the Cloudflare CLI. Production CI needs `CLOUDFLARE_ACCOUNT_ID` and a Worker deployment token. Supply the `EMAIL_API_ORIGIN` and `EMAIL_INGEST_SECRET` bindings on the initial deploy with `--secrets-file <path>`. The secret must match the Railway backend's ingest credential. Use an HTTPS origin without a path. Domain-specific Email Routing rules are managed separately from deployment.

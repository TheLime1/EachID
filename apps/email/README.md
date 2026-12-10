# Inbound email

`eachid-email` receives Cloudflare Email Routing events. It sends the SMTP envelope sender and recipient, decoded subject, and up to 32,768 UTF-16 code units of plain text to the EachID API over HTTPS. The API accepts mail for registered inboxes on verified workspace domains and encrypts the stored body. Longer text carries a truncation flag. HTML-only mail is converted to readable text before encryption. Attachments and HTML are excluded from storage. The incoming MIME size limit is 8 MiB.

## Connect a domain

1. For a custom domain, send `POST /v1/domains` with `{"name":"mail.example.com"}`. Publish the returned TXT record at the exact DNS name in `verification.name`.
2. Once the record is visible, send `POST /v1/domains/<id>/verify`. Create an inbox with `POST /v1/identities` on that verified domain.
3. In the domain's Cloudflare zone, enable Email Routing for the chosen mail domain. Review the required MX and SPF records against any existing mail service. Create a routing rule for the chosen inbox with **Send to a Worker** targeting `eachid-email`. The Worker and the routing zone must be in the same Cloudflare account.

Use a dedicated mail subdomain when existing addresses use a different MX provider. TXT verification proves ownership. Inbound SMTP begins once MX and the routing rule are active. [Cloudflare subdomain routing](https://developers.cloudflare.com/email-service/configuration/subdomains/) · [Routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/)

Managed inboxes use `agent+<uuid>@inbox.eachid.dev`. Enable subaddressing in Cloudflare Email Routing and create one literal `agent@inbox.eachid.dev` rule targeting the `eachid-email` Worker. The original envelope retains the UUID. The API accepts it only when it belongs to a provisioned inbox. [Cloudflare subaddressing](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#subaddressing)

## Deployment

From the repository root, `bun run --cwd apps/email build` bundles the Worker. `bun run --cwd apps/email deploy` builds and deploys using the Cloudflare CLI. Production CI needs `CLOUDFLARE_ACCOUNT_ID` and a Worker deployment token. Supply the `EMAIL_API_ORIGIN` and `EMAIL_INGEST_SECRET` bindings on the initial deploy with `--secrets-file <path>`. The secret must match the Railway backend's ingest credential. Use an HTTPS origin without a path. Domain-specific Email Routing rules are managed separately from deployment.

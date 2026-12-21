// Check both the bundled server resources and the actual downloads after the web build.
const internalDetails = /\/internal\/|\/webhooks\/|\/health\b|EmailWorker|EmailDelivery|X-EachID-Workspace|EMAIL_INGEST_SECRET|VAULT_KEK_BASE64|DATABASE_URL|VITE_[A-Z_]+|127\.0\.0\.1|up\.railway\.app|@eachid\/sdk|packages\.python|repository root|verify-eachid-web|\b(?:TODO|PostgreSQL|Drizzle|SQL|Bun|Clerk)\b/i;

export const codexConfig = `[mcp_servers.eachid]
url = "https://api.eachid.dev/mcp"
scopes = ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"]
http_headers = { "EachID-Require-Auth" = "true" }

[mcp_servers.eachid.oauth]
client_id = "https://chatgpt.com/oauth/codex/client.json"
callback_url = "http://127.0.0.1/callback"`;
export const codexLogin = "codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save,vault:read";

export function containsInternalDetails(text: string) {
  // Codex's published OAuth callback may appear in Markdown or highlighted HTML.
  const publicCallback = /("|&quot;)http:\/\/127\.0\.0\.1\/callback\1/g;
  // These two references are intentional public disclosures.
  return internalDetails.test(text.replace(publicCallback, "")
    .replaceAll("/v1/webhooks/{id}", "")
    .replaceAll("Clerk handles sign-in and connected client authorization.", ""));
}

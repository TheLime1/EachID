import card from "../../web/public/.well-known/mcp/server-card.json";
import openapi from "../../web/public/openapi.json";

// Both JSON files are bundled public assets. Resource URIs are identifiers, never fetch targets.
export const documents: ReadonlyMap<string, string> = new Map<string, string>([
  ["overview", [
    "# EachID developer guide",
    "EachID gives each Clerk organization a workspace for its verified domains, inbox identities and incoming mail.",
    "Read the developer guide at https://eachid.dev/docs. The machine-readable REST reference is at https://eachid.dev/openapi.json.",
    "Use resources/list to discover documents, or call get_documentation with one of the published topics.",
  ].join("\n\n")],
  ["authentication", [
    "# REST authentication",
    "An independent agent can register at https://api.eachid.dev/oauth/register, use the client_credentials grant at /oauth/token, and read its own /v1/agent-profile. Follow https://eachid.dev/auth.md for the request formats.",
    "For organization resources, sign in at https://eachid.dev/workspace, select an organization and send its short-lived Clerk session token as an Authorization bearer.",
    "Members can read organization domains, identities and messages. Administrators can modify workspace records and access the vault. The API derives the workspace from the signed session.",
    "The remote documentation MCP endpoint is public and accepts requests without authentication.",
  ].join("\n\n")],
  ["domains", [
    "# Verify a domain",
    "An organization administrator can register the exact inbox hostname through POST /v1/domains with a JSON name field.",
    "Publish the TXT name and value from the response in the domain's authoritative DNS. Call POST /v1/domains/{id}/verify once the record propagates. Keep the TXT record in place.",
    "After verification, create inbox identities for that hostname. Inbound delivery also requires the appropriate MX records and a Cloudflare Email Routing rule for the Email Worker.",
  ].join("\n\n")],
  ["openapi", JSON.stringify(openapi)],
  ["server-card", JSON.stringify(card)],
]);

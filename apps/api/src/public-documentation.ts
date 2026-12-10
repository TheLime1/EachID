import card from "../../web/public/.well-known/mcp/server-card.json";
import openapi from "../../web/public/openapi.json";

// Both JSON files are bundled public assets. Resource URIs are identifiers, never fetch targets.
export const documents: ReadonlyMap<string, string> = new Map<string, string>([
  ["overview", [
    "# EachID developer guide",
    "Each Clerk developer account has a personal workspace. Open Agents and create an agent with a name to generate its inbox. The API equivalent is POST /v1/agents with a name field and a Clerk session bearer.",
    "Read the developer guide at https://eachid.dev/docs. The machine-readable REST reference is at https://eachid.dev/openapi.json.",
    "Use resources/list to discover documents, or call get_documentation with one of the published topics.",
  ].join("\n\n")],
  ["authentication", [
    "# REST authentication",
    "An independent agent can register at https://api.eachid.dev/oauth/register, use the client_credentials grant at /oauth/token, and read its own /v1/agent-profile. Follow https://eachid.dev/auth.md for the request formats.",
    "For your workspace, sign in at https://eachid.dev/workspace and send your short-lived Clerk session token as an Authorization bearer.",
    "The API uses the signed user ID to select the personal workspace. The account owner manages agents, inboxes, custom domains and vault entries.",
    "The remote documentation MCP endpoint is public and accepts requests without authentication.",
  ].join("\n\n")],
  ["domains", [
    "# Verify a domain",
    "For a custom domain, the developer can register the exact inbox hostname through POST /v1/domains with a JSON name field.",
    "Publish the TXT name and value from the response in the domain's authoritative DNS. Call POST /v1/domains/{id}/verify once the record propagates. Keep the TXT record in place.",
    "GET /v1/domains/{id}/setup returns the authoritative DNS provider, settings URL and relative TXT host. The authenticated workspace MCP tools prepare_domain and verify_domain implement the same workflow. After verifying, create the exact inbox identity and forward its address at the existing mail provider to the returned forwardingAddress.",
    "Search the NameSilo first-year offers with GET /v1/domain-shop/search?q=coolagent. A personal Clerk bearer is required. Search returns current availability, prices in USD cents, and whether checkout is available. Buying a domain requires a separate checkout.",
  ].join("\n\n")],
  ["openapi", JSON.stringify(openapi)],
  ["server-card", JSON.stringify(card)],
]);

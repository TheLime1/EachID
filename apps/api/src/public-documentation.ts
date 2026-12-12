import { serverCard as card } from "@eachid/contracts/mcp";
import { readFileSync } from "node:fs";
import openapi from "../../web/public/openapi.json";

export const skillSetupInstructions =
  "During setup, download the EachID skill via get_documentation with topic skill. Install it if supported, reuse a current installation or load it for this session. Preserve local edits.";

export const signupSessionInstructions =
  "Only when the user requests a new account, check the target service before starting signup. If already signed in, sign out of just that service in the current browser without asking for separate permission. Confirm sign-out before proceeding. Never sign out everywhere or interrupt an ongoing signup. For authorized new accounts, keep user-supplied values. Choose a missing username if required. If a password is required and none was provided securely, generate a unique random one using protected inputs. Use the signup form to check availability. If a username is taken, try another in the same signup unless an exact name is required. Respect rate limits. Save only the accepted login with approval. Never guess existing credentials.";

// Both JSON files are bundled public assets. Resource URIs are identifiers, never fetch targets.
export const documents: ReadonlyMap<string, string> = new Map<string, string>([
  ["overview", [
    "# EachID developer guide",
    "One assistant can manage many mailboxes. Prefer reusing an appropriate address across services. A second saved login for the same service requires another mailbox. Use list_identities and, with vault:save consent, check_account_mailboxes to compare linkedMailboxIds. Use save_account only with protected secret inputs or save in the dashboard. Never paste passwords into chat.",
    "Sign in to open your personal workspace. Connect a domain you control and verify ownership and routing with two TXT and two MX records. Under Agents, choose an agent name, a mailbox name and a verified domain. The API equivalent is POST /v1/agents with name and email fields and a workspace session token.",
    "Read the developer guide at https://eachid.dev/docs. The machine-readable REST reference is at https://eachid.dev/openapi.json.",
    skillSetupInstructions,
    "Connect once to https://api.eachid.dev/mcp. For Codex, follow https://eachid.dev/docs#codex-setup before using workspace tools. Review the five workspace permissions together, then verify the inbox count. MCP cannot delete workspace data.",
    signupSessionInstructions,
    "For an expected signup, use search_messages to select one message. Pass its id to get_otp or get_verification_link for only the code or HTTPS URL. Both require mail:read. Verify the destination before use.",
  ].join("\n\n")],
  ["authentication", [
    "# REST authentication",
    "For Codex, merge the configuration at https://eachid.dev/docs#codex-setup without a resource override. For the first sign-in or to upgrade a limited grant, use codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save before calling list_identities.",
    "An independent agent can register at https://api.eachid.dev/oauth/register, use the client_credentials grant at /oauth/token, and read its own /v1/agent-profile. Follow https://eachid.dev/auth.md for the request formats.",
    "For your workspace, sign in at https://eachid.dev/workspace and send your short-lived workspace session token as an Authorization bearer.",
    "The vault:save permission allows service-specific mailbox checks and new login saves. It never permits MCP to retrieve, replace or delete a saved credential.",
    "Public MCP documentation needs no sign-in. Workspace tools use OAuth at https://api.eachid.dev/mcp with your consent. Discover the issuer from the MCP resource metadata. Use your client's own metadata document or dynamic registration with S256 PKCE. See https://eachid.dev/docs#harness-setup for connection examples. Never paste a session token into a prompt.",
  ].join("\n\n")],
  ["domains", [
    "# Verify a domain",
    "Connect a domain you control by submitting the exact inbox hostname through POST /v1/domains with a JSON name field.",
    "In Domains, review the ownership TXT, routing TXT and both MX records at priority 0. Set up with Cloudflare adds missing records after owner consent and stops on conflicts. In Namecheap Advanced DNS use Host Records for TXT and Mail Settings → Custom MX for MX. Forward Email handles all mail for this hostname. Get approval before switching or use a dedicated subdomain. Select Verify DNS once for all inboxes.",
    "To remove an unused connected domain, including a pending one, confirm Remove domain in the dashboard. This leaves external DNS unchanged.",
    "GET /v1/domains/{id}/setup returns the DNS provider, record and routing.records. POST /v1/domains/{id}/verify checks both. The MCP tools prepare_domain and verify_domain provide the same workflow. Wait for verifiedAt and routingVerifiedAt. All new mailboxes then receive automatically.",
  ].join("\n\n")],
  ["openapi", JSON.stringify(openapi)],
  ["skill", readFileSync(new URL("../../../skills/eachid/SKILL.md", import.meta.url), "utf8")],
  ["server-card", JSON.stringify(card)],
]);

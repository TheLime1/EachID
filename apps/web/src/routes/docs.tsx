import { lazy, Suspense, useState } from "react";
import { AnchorProvider, TOCItem } from "fumadocs-core/toc";
const Reference = lazy(() =>
  import("@scalar/api-reference-react").then((m) => ({
    default: m.ApiReferenceReact,
  })),
);
import { createFileRoute } from "@tanstack/react-router";

import { AgentSetup } from "../components/agent-setup";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { publicHead } from "../seo";

export const Route = createFileRoute("/docs")({
  head: () => {
    const head = publicHead("/docs", "Agent Email API and MCP Developer Guide · EachID",
    "Connect an AI agent to EachID with MCP, create inboxes, verify custom domains and search incoming mail with the REST API.", "/developer.md");
    return { ...head, meta: [...head.meta, { name: "theme-color", content: "#070809" }] };
  },
  component: Docs,
});
const guides = [
  [
    "Create an agent",
    "Connect your domain or buy one through EachID first. Under Agents, enter an agent and mailbox name, choose a verified domain and tag color, then select Create agent. You can change the color later in the agent directory. When using the API, reuse a UUID Idempotency-Key to retry the same request.",
    'POST /v1/agents HTTP/1.1\nHost: api.eachid.dev\nAuthorization: Bearer <workspace session token>\nContent-Type: application/json\n\n{"name":"Research","email":"research@example.com","color":"teal"}',
  ],
  [
    "Independent OAuth profiles",
    "Register a client with a name and store the returned client ID and secret. Exchange those credentials for a ten-minute bearer token to read your agent's profile. The authentication guide covers the request formats, renewal and account closure.",
    'POST /oauth/register HTTP/1.1\nHost: api.eachid.dev\nContent-Type: application/json\n\n{"client_name":"Documentation assistant"}',
  ],
  [
    "Workspace authentication",
    "MCP clients use OAuth. For direct REST requests, obtain a workspace session token from the signed-in application and send it as a bearer. Keep tokens out of prompts.",
    "GET /v1/identities HTTP/1.1\nHost: api.eachid.dev\nAuthorization: Bearer <workspace session token>",
  ],
  [
    "Verify a domain",
    "Open Domains, choose Connect your domain, and enter your domain. Open the detected DNS provider. Add the TXT host and value shown, use automatic TTL, then select Verify DNS. At Namecheap, add the record under Advanced DNS → Host Records. The dashboard can also copy the instructions for your agent. Keep the TXT record in place.",
    'POST /v1/domains\n{"name":"mail.example.com"}\n\nPOST /v1/domains/{id}/verify\n\nPOST /v1/identities\n{"name":"Support","agent":"Support team","email":"support@mail.example.com"}',
  ],
  [
    "Receive mail",
    "Inbox shows incoming mail for every agent. Select an agent or search by name, address, sender or subject. For a domain you connected, forward the new address at your mail provider to the destination shown in Agents. EachID sets up forwarding automatically on domains purchased here. Send a test message and select Open inbox to confirm delivery.",
    "GET /v1/messages\nGET /v1/messages?q=Research\nGET /v1/messages?inbox={identityId}\nGET /v1/messages/{id}",
  ],
  [
    "Find a domain",
    "Use the homepage to check availability, first-year prices and estimated renewals without signing in. To purchase, sign in and choose Domains → Buy a domain. When checkout is available, enter your registrant details, pay the displayed total, and follow your order in the workspace. Auto-renewal is off.",
    "GET /v1/domain-shop/search?q=coolagent\nGET /v1/domain-shop/orders",
  ],
  [
    "Vault",
    "You can store a labeled secret and retrieve it by ID. The collection returns labels and timestamps. Reading a single entry returns its value.",
    "POST /v1/vault\nGET /v1/vault\nGET /v1/vault/{id}\nDELETE /v1/vault/{id}",
  ],
  [
    "Workspace MCP",
    "Choose Copy agent setup and paste it into your agent. It can use the skill to connect to one Streamable HTTP server. If your client needs manual setup, add the URL below. Public documentation works immediately. EachID asks for consent when you use your personal workspace.",
    "https://api.eachid.dev/mcp",
  ],
  [
    "Agent permissions",
    "Approve only what you need. If a tool requests an additional permission, reconnect with that scope included. Setup can be verified by listing inboxes without opening any mail.",
    "inboxes:read   list_identities\nmail:read      list_messages, search_messages, read_message\n               get_otp, get_verification_link\ninboxes:write  create_agent, update_agent\ndomains:write  prepare_domain, verify_domain",
  ],
  [
    "Verify an account signup",
    "Find the expected signup email with search_messages. Pass its message ID to the tool you need. You get just the code or HTTPS link. EachID never opens the link. Check its destination against the service you signed up for. If there is no clear match, the result includes a null value and a reason.",
    'get_otp({ "id": "<message UUID>" })\nget_verification_link({ "id": "<message UUID>" })',
  ],
  [
    "Public agent tools",
    "Call get_documentation on the same server for the skill, an overview, authentication, domains or OpenAPI. The documentation agent also supports A2A.",
    "A2A     https://eachid.dev/.well-known/agent-card.json\nSearch  https://eachid.dev/.well-known/search?q=domains",
  ],
  [
    "TypeScript",
    "Pass a current workspace session token to list your inboxes. Keep the token out of source code and logs.",
    "async function listInboxes(sessionToken: string) {\n  const response = await fetch(\"https://api.eachid.dev/v1/identities\", {\n    headers: { Authorization: \"Bearer \" + sessionToken },\n    redirect: \"error\",\n    cache: \"no-store\",\n  });\n  if (!response.ok) throw new Error(\"Request failed: \" + response.status);\n  return response.json();\n}",
  ],
  [
    "Python",
    "Use the Python standard library to list inboxes with a current workspace session token.",
    "from http.client import HTTPSConnection\nimport json\n\ndef list_inboxes(session_token):\n    connection = HTTPSConnection(\"api.eachid.dev\", timeout=15)\n    try:\n        connection.request(\"GET\", \"/v1/identities\", headers={\n            \"Authorization\": \"Bearer \" + session_token\n        })\n        response = connection.getresponse()\n        if response.status != 200:\n            raise RuntimeError(f\"Request failed: {response.status}\")\n        return json.load(response)\n    finally:\n        connection.close()",
  ],
];
const guideAnchor = (title: string) => title.toLowerCase().replaceAll(" ", "-");
const toc = guides.map(([title]) => ({
  title,
  url: "#" + guideAnchor(title),
  depth: 2,
}));
function Docs() {
  const [reference, setReference] = useState(false);
  return (
    <div className="public-site docs-page">
      <SiteHeader current="Developers" />
      <main className="guide">
        <div className="eyebrow">DEVELOPER GUIDE</div>
        <h1>Connect to EachID.</h1>
        <p>
          Copy the setup prompt and paste it into your agent. Sign in to EachID and approve only the permissions you need.
        </p>
        <div className="agent-setup-actions">
          <AgentSetup className="primary" />
          <AgentSetup full />
          <a href="/.well-known/agent-skills/eachid/SKILL.md">Read the skill</a>
          <a href="/blog/connect-codex-to-eachid">Codex setup guide</a>
          <a href="/auth.md">Authentication guide</a>
        </div>
        <AnchorProvider toc={toc}>
          <nav className="doc-toc" aria-label="On this page">
            {toc.map((item) => (
              <TOCItem key={item.url} href={item.url}>
                {item.title}
              </TOCItem>
            ))}
          </nav>
        </AnchorProvider>
        {guides.map(([title, body, code]) => (
          <section key={title}>
            <h2 id={guideAnchor(title)}>
              {title}
            </h2>
            <p>{body}{title === "Workspace authentication" && <>{" "}<a href="/workspace">Sign in to EachID</a></>}</p>
            <pre tabIndex={0} role="group" aria-label={title + " example"}>{code}</pre>
          </section>
        ))}
        <button id="api-reference" type="button" className="primary" onClick={() => setReference(!reference)}>
          {reference ? "Close API reference" : "Explore API reference"}
        </button>{" "}
        <a className="secondary" href="/openapi.json">
          OpenAPI specification ↗
        </a>
        {reference && (
          <Suspense fallback={<p>Loading reference…</p>}>
            <Reference
              configuration={{
                url: "/openapi.json",
                withDefaultFonts: false,
                hideTestRequestButton: true,
              }}
            />
          </Suspense>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

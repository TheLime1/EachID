import { lazy, Suspense, useState } from "react";
import { AnchorProvider, TOCItem } from "fumadocs-core/toc";
const Reference = lazy(() =>
  import("@scalar/api-reference-react").then((m) => ({
    default: m.ApiReferenceReact,
  })),
);
import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { Brand } from "../components/brand";
export const Route = createFileRoute("/docs")({ component: Docs });
const guides = [
  [
    "Agent signup",
    "Register a client with a name and store the returned client ID and secret. Exchange those credentials for a ten-minute bearer token to read your agent's profile. The authentication guide covers the request formats, renewal and account closure.",
    'POST /oauth/register HTTP/1.1\nHost: api.eachid.dev\nContent-Type: application/json\n\n{"client_name":"Documentation assistant"}',
  ],
  [
    "Workspace authentication",
    "Sign in with Clerk and select an organization. Select Copy CLI session token in the workspace to copy a short-lived token for that organization. Pass it to the API as a bearer token. Supply EACHID_TOKEN through the process environment when using the CLI, MCP server or Python client.",
    "GET /v1/identities HTTP/1.1\nHost: api.eachid.dev\nAuthorization: Bearer <Clerk session token>",
  ],
  [
    "Verify a domain",
    "An organization administrator can register a hostname the organization controls. Publish the TXT record returned in verification, then request verification. Once verified, create inbox addresses on that exact hostname.",
    'POST /v1/domains\n{"name":"mail.example.com"}\n\nPOST /v1/domains/{id}/verify\n\nPOST /v1/identities\n{"name":"Support","agent":"Support team","email":"support@mail.example.com"}',
  ],
  [
    "Receive mail",
    "Route each registered address to the eachid-email Worker. Your inbox receives mail from external services regardless of their sign-in provider. Choose Open inbox to read the latest messages for that address. HTML-only mail is displayed as text.",
    "GET /v1/messages?inbox={identityId}\nGET /v1/messages/{id}",
  ],
  [
    "Vault",
    "Organization administrators can store a labeled secret and retrieve it by ID. The collection returns labels and timestamps. Reading a single entry decrypts its value.",
    "POST /v1/vault\nGET /v1/vault\nGET /v1/vault/{id}\nDELETE /v1/vault/{id}",
  ],
  [
    "CLI",
    "Run from the repository root to list identities for the organization in your session. The CLI defaults to the hosted Railway API. Set EACHID_API_URL to use a trusted local development origin.",
    "bun packages/cli/index.ts identities --json",
  ],
  [
    "Public agent tools",
    "Connect an MCP client over Streamable HTTP to call get_documentation. A2A clients can discover the documentation agent from its agent card. Both services answer public developer questions without credentials.",
    "MCP     https://api.eachid.dev/mcp\nA2A     https://eachid.dev/.well-known/agent-card.json\nSearch  https://eachid.dev/.well-known/search?q=domains",
  ],
  [
    "Workspace MCP",
    "Configure your MCP client to launch Bun with the absolute path to this entry point and pass the session environment to the process. The list_identities tool reads the active organization's identities over stdio.",
    "bun packages/mcp/index.ts",
  ],
  [
    "TypeScript",
    "Use the workspace SDK from a Bun workspace that depends on @eachid/sdk. Pass the session explicitly or use workspaceRequest with a Clerk getToken function to obtain a fresh token for each request.",
    'import { listIdentities, productionApi } from "@eachid/sdk";\nconst token = process.env.EACHID_TOKEN;\nif (!token) throw new Error("Set EACHID_TOKEN");\nconst rows = await listIdentities(process.env.EACHID_API_URL || productionApi, token);',
  ],
  [
    "Python",
    "Run from the repository root. The standard-library client reads the session token and optional API origin from the process environment.",
    "from packages.python.eachid import list_identities\n\nfor identity in list_identities():\n    print(identity[\"email\"])",
  ],
];
const toc = guides.map(([title]) => ({
  title,
  url: "#" + title.toLowerCase().replace(/ /g, "-"),
  depth: 2,
}));
function Docs() {
  const [reference, setReference] = useState(false);
  return (
    <>
      <header className="top">
        <Brand />
        <a className="nav-action" href="/workspace">
          Open workspace <ArrowUpRight size={15} />
        </a>
      </header>
      <main className="guide">
        <div className="eyebrow">DEVELOPER GUIDE</div>
        <h1>Connect to EachID.</h1>
        <p>
          Start with the <a href="/auth.md">agent authentication guide</a> or
          install the <a href="/.well-known/agent-skills/eachid/SKILL.md">EachID skill</a>.
          For organization domains and inboxes, use a Clerk workspace session.
        </p>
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
            <h2 id={toc.find((item) => item.title === title)!.url.slice(1)}>
              {title}
            </h2>
            <p>{body}</p>
            <pre>{code}</pre>
          </section>
        ))}
        <button className="primary" onClick={() => setReference(!reference)}>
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
    </>
  );
}

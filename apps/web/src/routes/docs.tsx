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
    "Authentication",
    "Sign in with Clerk and select an organization. In a signed-in frontend, getToken() returns a short-lived session token for that organization. Pass it to the API as a bearer token. Supply EACHID_TOKEN through the process environment when using the CLI, MCP server or Python client.",
    "GET /v1/identities HTTP/1.1\nHost: web-production-54430a4d.up.railway.app\nAuthorization: Bearer <Clerk session token>",
  ],
  [
    "Verify a domain",
    "An organization administrator can register a hostname the organization controls. Publish the TXT record returned in verification, then request verification. Once verified, create inbox addresses on that exact hostname.",
    'POST /v1/domains\n{"name":"mail.example.com"}\n\nPOST /v1/domains/{id}/verify\n\nPOST /v1/identities\n{"name":"Support","agent":"Support team","email":"support@mail.example.com"}',
  ],
  [
    "Receive mail",
    "Point Cloudflare Email Routing for your verified hostname at the eachid-email Worker. The inbox list returns up to 200 recent message headers. Open a message by ID to read its decrypted plain text. The truncated field indicates that the original text exceeded the stored length.",
    "GET /v1/messages\nGET /v1/messages/{id}",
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
    "MCP",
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
          Register domains, manage inbox identities and read incoming messages
          in your Clerk organization through the workspace API.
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

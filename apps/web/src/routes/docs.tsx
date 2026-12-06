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
    "CLI",
    "List sample identities as structured JSON from the repository root.",
    "bun packages/cli/index.ts identities --json",
  ],
  [
    "REST API",
    "Start the local API in a separate terminal, then request its fixture collection.",
    "bun run --cwd apps/api dev\ncurl http://127.0.0.1:3100/v1/identities",
  ],
  [
    "MCP",
    "Launch the fixture server with Bun from the checkout. Configure your MCP client with the absolute path to the entry point.",
    "bun packages/mcp/index.ts\n# Tool: list_demo_identities",
  ],
  [
    "SDKs",
    "Point either SDK at the local API. The Python client uses the standard library.",
    'import { listIdentities } from "@eashid/sdk"\nawait listIdentities("http://127.0.0.1:3100")\n\n# Python from the repository root\nfrom packages.python.eashid import list_identities\nprint(list_identities())',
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
        <h1>Connect to EashID.</h1>
        <p>
          Explore the same sample identities through the local API, CLI, and MCP
          server.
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

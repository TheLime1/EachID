import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, BadgeCheck, BookOpen, Globe2, Link2, Monitor } from "lucide-react";
import sections from "virtual:eachid-guide";
import { AgentSetup, CopyButton } from "../components/agent-setup";
import { DomainPrompt, Examples, ForwardingPrompt } from "../components/guide-examples";
import { GuideOutline } from "../components/guide-outline";
import { withIntegrationMarks } from "../components/integration-name";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { publicHead } from "../seo";
import docsCss from "../docs.css?url";

export const Route = createFileRoute("/docs")({
  head: () => {
    const head = publicHead(
      "/docs",
      "Agent Email API and MCP Developer Guide · EachID",
      "Connect your agent to EachID, create inboxes, verify local signups and manage saved logins in Vault. Includes MCP prompts and REST API examples.",
      "/developer.md",
    );
    return {
      ...head,
      links: [...head.links, { rel: "stylesheet", href: docsCss }],
      meta: [...head.meta, { name: "theme-color", content: "#070809" }],
    };
  },
  component: Docs,
});

const markdown = sections.map((section) => section.markdown).join("");

function MailStack() {
  return (
    <svg
      className="mail-stack"
      viewBox="0 0 260 205"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id="dots" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".8" fill="#ffffff42" />
        </pattern>
        <linearGradient id="plate" x2="1" y2="1">
          <stop stopColor="#455e10" />
          <stop offset=".7" stopColor="#101807" />
          <stop offset="1" stopColor="#799b22" />
        </linearGradient>
        <path
          id="tray"
          d="M-78 -32 Q-78 -46 -64 -46 H64 Q78 -46 78 -32 V32 Q78 46 64 46 H-64 Q-78 46 -78 32Z"
        />
      </defs>
      <rect width="260" height="205" fill="url(#dots)" />
      <path
        d="M24 54h10m-5-5v10m199 81h10m-5-5v10M178 13h8m-4-4v8M79 182h8m-4-4v8"
        stroke="#bbff3488"
      />
      {[140, 115, 90, 65].map((y, i) => (
        <g
          key={y}
          transform={"matrix(.84 .44 -.84 .44 130 " + y + ")"}
          stroke="currentColor"
          opacity={0.22 + 0.26 * i}
        >
          <use href="#tray" transform="translate(4 4)" fill="#1a200e" />
          <use
            href="#tray"
            fill={i === 3 ? "url(#plate)" : "#0c0f09"}
            strokeWidth="1.6"
          />
          {i === 3 && (
            <path
              d="M-74 -41 L-9 9 Q0 16 9 9 L74 -41 M-74 42 L-21 0 M74 42 L21 0"
              strokeWidth="2.3"
            />
          )}
        </g>
      ))}
    </svg>
  );
}

function Docs() {
  return (
    <div className="public-site docs-page">
      <SiteHeader current="Developers" />
      <main className="guide-shell">
        <GuideOutline />
        <article className="guide">
          {sections.map(({ id, depth, title, blocks }) => {
            const Heading = depth === 1 ? "h1" : depth === 2 ? "h2" : "h3";
            return (
              <section key={id} className={"guide-level-" + depth}>
                {depth === 1 && (
                  <>
                    <MailStack />
                    <div className="guide-kicker">
                      <BookOpen size={16} />
                      Documentation
                    </div>
                  </>
                )}
                <Heading id={id}>
                  {withIntegrationMarks(title)}
                  {depth !== 1 && (
                    <a href={"#" + id} aria-label={"Link to " + title}>
                      <Link2 size={18} />
                    </a>
                  )}
                </Heading>
                {blocks.map((block, i) =>
                  "html" in block ? (
                    <div key={i}>
                      <div
                        className="guide-text"
                        dangerouslySetInnerHTML={{ __html: block.html }}
                      />
                      {id === "workspace-mcp" && !i && (
                        <div className="guide-actions">
                          <AgentSetup className="primary" />
                          <AgentSetup full />
                        </div>
                      )}
                      {id === "verify-a-domain" && !i && <DomainPrompt />}
                      {id === "forwarding" && !i && <ForwardingPrompt />}
                    </div>
                  ) : (
                    <Examples key={i} samples={block.samples} title={title} />
                  ),
                )}
                {depth === 1 && (
                  <div className="guide-actions">
                    <CopyButton
                      label="Copy for AI"
                      title="Copy the full guide as Markdown"
                      value={markdown}
                    />
                    <a href="/docs/api" className="secondary">
                      API reference <ArrowUpRight size={16} />
                    </a>
                    <a href="/docs/verified-websites" className="secondary">
                      <BadgeCheck size={16} /> Verified websites
                    </a>
                    <a href="#local-or-cloud">
                      <Monitor size={15} />
                      Local or Cloud
                    </a>
                    <a href="#verify-a-domain">
                      <Globe2 size={15} />
                      Domain setup
                    </a>
                  </div>
                )}
                {id === "api-reference" && (
                  <a className="primary" href="/docs/api">
                    Explore API reference <ArrowUpRight size={16} />
                  </a>
                )}
              </section>
            );
          })}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowUpRight,
  BadgeCheck,
  ChevronRight,
  Braces,
  CircleCheck,
  CodeXml,
  Globe2,
  Inbox,
  KeyRound,
  LockKeyhole,
  Mail,
  BookOpen,
} from "lucide-react";
import { DomainPreview } from "../components/domain-preview";
import { AgentSetup } from "../components/agent-setup";
import { HeroFingerprint } from "../components/hero-fingerprint";
import { HowItWorks } from "../components/how-it-works";
import { SignupDemo } from "../components/signup-demo";
import { withIntegrationMarks } from "../components/integration-name";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { publicHead, publisher, structuredData } from "../seo";
import landingCss from "../landing.css?url";

export const Route = createFileRoute("/")({
  head: () => {
    const head = publicHead(
      "/",
      "EachID · Email Inboxes and Secure Logins for AI Agents",
      {
        search: "EachID gives AI agents a dedicated inbox for automating account creation. Receive verification codes, complete signups, and save logins in an encrypted vault.",
        social: "Give each AI agent its own inbox to receive verification codes, complete signups, and save logins in an encrypted vault.",
      },
      "/index.md",
    );
    return {
      links: [...head.links, { rel: "stylesheet", href: landingCss }],
      meta: [...head.meta, { name: "theme-color", content: "#070809" }],
      scripts: [structuredData(publisher), structuredData({
        "@type": "WebSite",
        name: "EachID",
        url: "https://eachid.dev/",
        publisher,
        potentialAction: {
          "@type": "SearchAction",
          target: "https://eachid.dev/.well-known/search?q={search_term_string}",
          "query-input": "required name=search_term_string",
        },
      })],
    };
  },
  component: Home,
});

const features = [
  {
    Icon: Inbox,
    title: "Persistent inboxes",
    text: "Reuse a mailbox across services or create a separate address for a new login.",
    href: "/docs#receive-mail",
    preview: (
      <>
        <Mail />
        <div>
          <strong>Research agent</strong>
          research@example.com
        </div>
      </>
    ),
  },
  {
    Icon: Globe2,
    title: "Agent domains",
    text: "Set up mail routing once for your domain. New inboxes work without another DNS change.",
    href: "#domains",
    preview: (
      <>
        <Globe2 />
        <div>
          <strong>example.com</strong>
          <CircleCheck size={14} /> DNS verified
        </div>
      </>
    ),
  },
  {
    Icon: KeyRound,
    title: "Encrypted vault",
    text: "Save logins with each mailbox. Sign in to EachID to access them on any device.",
    href: "/docs#vault",
    preview: (
      <>
        <LockKeyhole />
        <div>
          <strong>Research account</strong>
          research@example.com
        </div>
      </>
    ),
  },
];

const integrations = [
  { Icon: Braces, name: "REST API", href: "/docs/api" },
  { Icon: null, name: "MCP", href: "/docs#workspace-mcp" },
  { Icon: BookOpen, name: "Agent skill", href: "/.well-known/agent-skills/eachid/SKILL.md" },
  { Icon: CodeXml, name: "Code examples", href: "/docs#typescript" },
];

function Home() {
  return (
    <div className="public-site landing">
      <SiteHeader />
      <main>
        <section className="home-hero">
          <div className="hero-copy">
            <HeroFingerprint />
            <h1 aria-label="An identity for each agent">
              An <span>id</span>entity for <span>each</span> agent
            </h1>
            <p>Inboxes and secure logins for AI agents</p>
            <a
              className="hero-clients"
              href="/docs#workspace-mcp"
              aria-label="Connect Claude, Codex, ChatGPT, Grok Build, OpenCode, Gemini CLI and more via MCP"
            >
              <span className="hero-primary-clients">
                {withIntegrationMarks("Claude")}
                {withIntegrationMarks("Codex")}
                {withIntegrationMarks("ChatGPT")}
                <span className="hero-protocol">
                  <span>via</span> {withIntegrationMarks("MCP")}
                </span>
              </span>
              <span className="hero-more-clients">
                <span data-integration="Grok Build" title="Grok Build" />
                <span data-integration="OpenCode" title="OpenCode" />
                <span data-integration="Gemini CLI" title="Gemini CLI" />
                <span>and more</span>
              </span>
            </a>
          </div>
          <div className="hero-actions">
            <AgentSetup className="landing-button" />
            <div className="hero-secondary-actions">
              <a
                className="website-directory-button"
                href="/docs/verified-websites"
              >
                <BadgeCheck size={17} aria-hidden /> Verified websites{" "}
                <ChevronRight size={14} aria-hidden />
              </a>
              <a
                className="source-code-button"
                href="https://github.com/TheLime1/EachID"
              >
                <CodeXml size={17} aria-hidden /> Free &amp; open source on GitHub{" "}
                <ArrowUpRight size={14} aria-hidden />
              </a>
            </div>
          </div>
        </section>

        <section className="platform-section" id="platform">
          <SignupDemo />
          <HowItWorks />
          <h2>Inside the workspace</h2>
          <p>Manage your agents’ mail, domains, and secrets in one place.{" "}
            <a href="/blog/agent-email-alternatives">Compare email services</a>
          </p>
          <div className="feature-list">
            {features.map(({ Icon, title, text, href, preview }) => (
              <a key={href} href={href}>
                <div className="feature-art" aria-hidden="true">
                  <div>{preview}</div>
                </div>
                <h3>
                  <Icon size={19} /> {title} <ArrowUpRight size={17} />
                </h3>
                <p>{text}</p>
              </a>
            ))}
          </div>
          <nav
            className="integration-strip"
            aria-label="Developer integrations"
          >
            <span>Connect through</span>
            {integrations.map(({ Icon, name, href }) => (
              <a key={name} href={href}>
                {Icon && <Icon size={20} />}
                {withIntegrationMarks(name)}
              </a>
            ))}
          </nav>
        </section>
        <DomainPreview />
      </main>
      <SiteFooter />
    </div>
  );
}

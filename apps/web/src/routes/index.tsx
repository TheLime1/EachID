import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Braces,
  Cable,
  CircleCheck,
  CodeXml,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  Mail,
  Menu,
  BookOpen,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { Brand } from "../components/brand";
import { AgentSetup } from "../components/agent-setup";
import { HeroRays } from "../components/hero-rays";
import { SiteFooter } from "../components/site-chrome";
import { publicHead, publisher, structuredData } from "../seo";
import landingCss from "../landing.css?url";

export const Route = createFileRoute("/")({
  head: () => {
    const head = publicHead("/", "EachID · AI Agent Inboxes, Custom Domains and MCP",
      "Give AI agents persistent, receive-only email addresses. Manage inboxes, custom domains and credentials in one workspace and connect through a hosted MCP server.", "/index.md");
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
    label: "Inboxes",
    title: "Persistent inboxes",
    text: "Give each agent a dedicated address and read incoming mail in your workspace.",
    view: "Agents",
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
    label: "Domains",
    title: "Owned domains",
    text: "Connect a domain you own or find a new one for your agents’ addresses.",
    view: "Domains",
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
    label: "Vault",
    title: "Encrypted vault",
    text: "Store credentials under a label and reveal a secret when you need it.",
    view: "Vault",
    preview: (
      <>
        <LockKeyhole />
        <div>
          <strong>Research API key</strong>
          ••••••••••••••••
        </div>
      </>
    ),
  },
];

const integrations = [
  { Icon: Braces, name: "REST API", href: "/openapi.json" },
  { Icon: Cable, name: "MCP", href: "/docs#workspace-mcp" },
  { Icon: BookOpen, name: "Agent skill", href: "/.well-known/agent-skills/eachid/SKILL.md" },
  { Icon: CodeXml, name: "SDKs", href: "/docs#typescript" },
];

function LandingHeader() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header
      className="landing-header"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <Brand />
      <nav aria-label="Main navigation">
        <button
          ref={toggle}
          type="button"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-controls="landing-links"
          aria-expanded={open}
          onClick={(event) => {
            event.currentTarget.focus();
            setOpen(!open);
          }}
        >
          {open ? <X /> : <Menu />}
        </button>
        <div id="landing-links" data-open={open} onClick={() => setOpen(false)}>
          <a href="#platform">Platform</a>
          {features.map(({ label, view }) => (
            <a key={view} href={"/workspace?view=" + view}>
              {label}
            </a>
          ))}
          <a href="/docs">Developers</a>
          <a href="/blog">Blog</a>
        </div>
        <a href="/pricing">Pricing</a>
      </nav>
      <a className="landing-button" href="/workspace?view=Messages">
        Open workspace <ArrowUpRight size={16} />
      </a>
    </header>
  );
}

function Home() {
  return (
    <div className="landing">
      <LandingHeader />
      <main>
        <section className="home-hero">
          <div className="hero-copy">
            <HeroRays />
            <h1>
              An identity for
              <br /> every agent.
            </h1>
            <p>
              Give your AI agents persistent inboxes, custom domains, and an
              encrypted vault for credentials.
            </p>
          </div>
          <div className="hero-actions">
            <a className="landing-button" href="/workspace?view=Overview">
              <LayoutDashboard size={16} /> Explore workspace
            </a>
            <a className="hero-docs" href="/docs">
              Read docs <ArrowUpRight size={14} />
            </a>
            <AgentSetup className="hero-mcp" />
          </div>
        </section>

        <section className="platform-section" id="platform">
          <h2>Inside the workspace</h2>
          <p>Manage your agents’ mail, domains, and secrets in one place.{" "}
            <a href="/blog/agent-email-alternatives">Compare email services</a>
          </p>
          <div className="feature-list">
            {features.map(({ Icon, title, text, view, preview }) => (
              <a key={view} href={"/workspace?view=" + view}>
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
                <Icon size={20} />
                {name}
              </a>
            ))}
          </nav>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

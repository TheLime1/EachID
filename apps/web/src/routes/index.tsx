import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Braces,
  Cable,
  CodeXml,
  Globe2,
  Inbox,
  KeyRound,
  Terminal,
} from "lucide-react";
import { SiteFooter, SiteHeader } from "../components/site-chrome";

export const Route = createFileRoute("/")({ component: Home });

const features = [
  {
    Icon: Inbox,
    title: "Persistent inboxes",
    text: "Give each agent its own address and read the mail it receives.",
    view: "Agents",
  },
  {
    Icon: Globe2,
    title: "Owned domains",
    text: "Connect a domain you own or find a new one for your agent addresses.",
    view: "Domains",
  },
  {
    Icon: KeyRound,
    title: "Encrypted vault",
    text: "Store credentials by label and reveal a secret when you need it.",
    view: "Vault",
  },
];

const integrations = [
  { Icon: Braces, name: "REST API", href: "/openapi.json" },
  { Icon: Cable, name: "MCP", href: "/docs#workspace-mcp" },
  { Icon: Terminal, name: "CLI", href: "/docs#cli" },
  { Icon: CodeXml, name: "SDKs", href: "/docs#typescript" },
];

function Home() {
  return (
    <>
      <SiteHeader />
      <main className="site-width">
        <section className="home-hero">
          <div className="hero-copy">
            <h1>
              Identity for
              <br />
              <span>every agent.</span>
            </h1>
            <p>
              Give your AI agents a persistent inbox, a domain of their own, and
              a secure place for credentials.
            </p>
            <div className="actions">
              <a className="primary" href="/workspace?view=Overview">
                Explore workspace <ArrowRight size={17} />
              </a>
              <a className="secondary" href="/docs">
                <BookOpen size={16} /> Read docs
              </a>
            </div>
          </div>
          <img
            className="hero-photo"
            src="/images/agent-lanyard.webp"
            width={1402}
            height={1122}
            alt="An EachID research agent badge with a pixel-art robot portrait on a green lanyard"
            fetchPriority="high"
          />
        </section>
        <nav className="integration-strip" aria-label="Developer integrations">
          <span>Connect through</span>
          {integrations.map(({ Icon, name, href }) => (
            <a key={name} href={href}>
              <Icon size={21} />
              {name}
            </a>
          ))}
        </nav>
        <section className="platform-section" id="platform">
          <div className="section-intro">
            <h2>Inside the workspace</h2>
            <p>
              Manage the addresses, mail, and secrets behind your agents in one
              place.
            </p>
          </div>
          <div className="feature-list">
            {features.map(({ Icon, title, text, view }) => (
              <a key={view} href={"/workspace?view=" + view}>
                <span className="feature-icon">
                  <Icon size={22} />
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
                <ArrowUpRight className="feature-arrow" size={20} />
              </a>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

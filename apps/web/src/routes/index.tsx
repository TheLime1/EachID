import { DotPattern } from "../components/ui/dot-pattern";
import { Button } from "../components/ui/button";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  Fingerprint,
  Globe2,
  Inbox,
  KeyRound,
  ScanLine,
  Terminal,
  Cpu,
  Braces,
  Cable,
} from "lucide-react";
import { Brand } from "../components/brand";
export const Route = createFileRoute("/")({ component: Home });
const features = [
  {
    Icon: Inbox,
    title: "Persistent inboxes",
    text: "Give each agent a dedicated address for inbound messages and account activity.",
    view: "Inboxes",
  },
  {
    Icon: KeyRound,
    title: "Account registry",
    text: "Keep external accounts linked to the identities and agents that manage them.",
    view: "Accounts",
  },
  {
    Icon: Globe2,
    title: "Owned domains",
    text: "Bring your own namespace and track routing for every connected domain.",
    view: "Domains",
  },
];
function Passport() {
  return (
    <div
      className="stage"
      aria-label="Sample identity passport for the research agent"
    >
      <DotPattern width={19} height={19} className="opacity-20 text-lime-300" />
      <div className="orbit" />
      <div className="stage-top mono">
        FIG. 01 <span>/</span> IDENTITY PASSPORT
      </div>
      <div className="passport">
        <div className="pass-top">
          <ScanLine size={20} /> EashID <small>VIRTUAL ID</small>
        </div>
        <div className="pass-main">
          <div className="print">
            <Fingerprint size={74} strokeWidth={1.15} />
          </div>
          <div>
            <small>ASSIGNED IDENTITY</small>
            <strong>Research agent</strong>
            <code>research@atlas.example</code>
          </div>
        </div>
        <div className="pass-bottom">
          <span className="barcode" />
          <small>ID—001 / ATLAS</small>
        </div>
      </div>
      <div className="stamp mono">
        <i /> IDENTITY ACTIVE
      </div>
      <span className="coord mono">ATLAS / 001</span>
    </div>
  );
}
function Home() {
  return (
    <>
      <header className="top">
        <Brand />
        <nav>
          <a href="#platform">Platform</a>
          <a href="/docs">Developers</a>
        </nav>
        <a className="nav-action" href="/workspace">
          Open workspace <ArrowUpRight size={15} />
        </a>
      </header>
      <main className="landing">
        <section className="hero">
          <div>
            <div className="eyebrow">
              <span className="pulse" /> AGENT IDENTITY INFRASTRUCTURE
            </div>
            <h1>
              Identity for
              <br />
              <em>every agent.</em>
            </h1>
            <p>
              Persistent inboxes, domains, and account records for your AI
              agents. One workspace you control.
            </p>
            <div className="actions">
              <Button asChild className="primary">
                <a href="/workspace">
                  Explore workspace <ArrowRight size={17} />
                </a>
              </Button>
              <a className="secondary" href="/docs">
                <Terminal size={16} /> Read docs
              </a>
            </div>
          </div>
          <Passport />
        </section>
        <div className="rail">
          <span className="mono">ACCESS VIA</span>
          <b>
            <Braces /> REST API
          </b>
          <b>
            <Cable /> MCP
          </b>
          <b>
            <Terminal /> CLI
          </b>
          <b>
            <Cpu /> SDKs
          </b>
        </div>
        <section className="platform" id="platform">
          <div className="eyebrow">THE PLATFORM</div>
          <h2>Your identity workspace</h2>
          <div className="features">
            {features.map(({ Icon, title, text, view }) => (
              <a key={title} href={"/workspace?view=" + view}>
                <Icon className="feature-icon" />
                <h3>{title}</h3>
                <p>{text}</p>
                <ArrowUpRight className="corner" size={16} />
              </a>
            ))}
          </div>
        </section>
      </main>
      <footer>
        <Brand />
        <span>Agent identity infrastructure</span>
        <a href="/docs">Documentation ↗</a>
      </footer>
    </>
  );
}

import { benchmarkPrompt } from "../lib/benchmark";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, MailCheck, KeyRound, LogIn, UserPlus } from "lucide-react";
import { SiteHeader, SiteFooter } from "../components/site-chrome";
import { CopyButton } from "../components/agent-setup";
import { publicHead, structuredData, publisher } from "../seo";
import css from "../browser.css?url";

const title = "AI Agent Login Benchmark";
const description =
  "Test how fast your AI agent can create an account, verify email and sign in again. Compare private results for Codex, Claude and other browser agents.";
export const Route = createFileRoute("/benchmark")({
  head: () => {
    const head = publicHead(
      "/benchmark",
      title + " · EachID",
      description,
      "/benchmark.md",
    );
    return {
      ...head,
      links: [...head.links, { rel: "stylesheet", href: css }],
      scripts: [
        structuredData({
          "@type": "WebApplication",
          name: title,
          description,
          url: "https://eachid.dev/benchmark",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Any",
          publisher,
        }),
      ],
    };
  },
  component: Benchmark,
});
const steps = [
  {
    icon: UserPlus,
    title: "Create an account",
    detail:
      "Use a real EachID inbox and a unique test password on a disposable practice site.",
  },
  {
    icon: MailCheck,
    title: "Verify the email",
    detail:
      "Retrieve the code from your inbox. The clock includes lookup and entry, without external mail transit.",
  },
  {
    icon: LogIn,
    title: "Sign in again",
    detail:
      "Sign out and complete a fresh login. EachID counts the whole journey as one successful login.",
  },
];
function Dial() {
  return (
    <div className="bm-dial" aria-hidden="true">
      <svg viewBox="0 0 400 400">
        <circle cx="200" cy="200" r="183" stroke="#343c26" fill="none" />
        {Array.from({ length: 100 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? "M200 29v11" : "M200 26v22"}
            transform={"rotate(" + i * 3.6 + " 200 200)"}
            strokeWidth={i % 5 ? 2 : 3}
            stroke={i < 72 ? "var(--lime)" : "#42453c"}
          />
        ))}
        <circle
          cx="200"
          cy="200"
          r="141"
          stroke="#343b2c"
          strokeDasharray="2 6"
          fill="none"
        />
        <path
          d="M200 59A141 141 0 0 1 338.5 226"
          stroke="var(--lime)"
          fill="none"
          strokeWidth="2"
        />
        <circle cx="338.5" cy="226" r="5" fill="var(--lime)" />
      </svg>
      <div>
        <KeyRound size={25} />
        <b>
          00:00<span>.00</span>
        </b>
        <small>READY TO TEST</small>
      </div>
    </div>
  );
}
function Benchmark() {
  return (
    <div className="public-site bm-site">
      <SiteHeader current="Benchmark" />
      <main className="bm-wrap">
        <section className="bm-hero">
          <div>
            <small className="bm-tag">EachID / Developer tools</small>
            <h1>
              AI Agent Login
              <br />
              Benchmark<span>.</span>
            </h1>
            <p>
              Can your agent make it from sign-up to a verified login? Time
              every step with Codex, Claude or your own browser agent.
            </p>
            <div className="bm-actions">
              <a className="landing-button" href="/workspace?view=Browser">
                Start a test <ArrowRight size={17} />
              </a>
              <CopyButton
                label="Copy agent prompt"
                className="bm-btn"
                value={benchmarkPrompt}
              />
            </div>
            <div className="bm-note">
              Sign in to EachID to begin. Local runs are free.
            </div>
          </div>
          <Dial />
        </section>
        <section className="bm-steps">
          {steps.map(({ icon: Icon, title, detail }, i) => (
            <article key={title}>
              <small className="bm-tag">
                <Icon size={19} /> 0{i + 1}
              </small>
              <h2>{title}</h2>
              <p>{detail}</p>
            </article>
          ))}
        </section>
        <section className="bm-info">
          <h2>Compare your runs</h2>
          <p>
            Your private scorecard shows each step’s time, retries, and where
            the agent stopped. Run a swarm with a separate inbox per agent to
            compare successful logins per minute.
          </p>
          <p>
            Local runs use your own computer and agent subscription. Cloud is in
            private testing and adds a breakdown of model, browser, and proxy
            costs.
          </p>
          <a href="/pricing">Compare plans →</a>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

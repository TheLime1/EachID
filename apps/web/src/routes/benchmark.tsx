import { benchmarkPrompt } from "../lib/benchmark";
import { createFileRoute } from "@tanstack/react-router";
import { Bot, LockKeyhole, ArrowRight } from "lucide-react";
import { Exercise } from "../components/exercise";
import { useState } from "react";
import { SiteHeader, SiteFooter } from "../components/site-chrome";
import { CopyButton } from "../components/agent-setup";
import { publicHead, structuredData, publisher } from "../seo";
import css from "../browser.css?url";

const title = "AI Agent Login Benchmark";
const description =
  "Test how fast your AI agent can create an account, verify email and sign in again. Compare private results for Codex, Claude and other browser agents.";
export const Route = createFileRoute("/benchmark")({
  validateSearch: (s): { id?: string } =>
    typeof s.id === "string" ? { id: s.id } : {},
  head: ({ match }) => {
    if (match.search.id !== undefined)
      return {
        meta: [
          { title: "Login exercise · EachID" },
          { name: "robots", content: "noindex,nofollow,noarchive" },
          { name: "referrer", content: "no-referrer" },
        ],
        links: [{ rel: "stylesheet", href: css }],
      };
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

function Preview() {
  const [login, setLogin] = useState(false);
  return (
    <>
      <div className="bm-switch" role="group" aria-label="Preview form">
        <button
          type="button"
          aria-pressed={!login}
          onClick={() => setLogin(false)}
        >
          Sign up
        </button>
        <button
          type="button"
          aria-pressed={login}
          onClick={() => setLogin(true)}
        >
          Sign in
        </button>
      </div>
      <form
        onSubmit={(e) => e.preventDefault()}
        aria-label="Practice form"
        autoComplete="off"
      >
        <label>
          Email
          <input type="email" placeholder="agent@eachid.email" disabled />
        </label>
        <label>
          Password
          <input type="password" placeholder="••••••••••••" disabled />
        </label>
        <button className="bm-btn primary" type="submit" disabled>
          {login ? "Sign in" : "Create account"}
          <ArrowRight size={16} />
        </button>
      </form>
      <small className="bm-locked">
        <LockKeyhole size={14} />
        Only an assigned EachID exercise can unlock this form.
      </small>
    </>
  );
}
function Benchmark() {
  const { id } = Route.useSearch();
  const active = id !== undefined;
  return (
    <div className="public-site bm-site">
      <SiteHeader current="Benchmark" />
      <main className="bm-wrap">
        <section className="bm-hero">
          <div>
            <small className="bm-tag">
              <Bot size={18} /> EachID / Agent testing
            </small>
            <h1>
              AI Agent Login
              <br />
              Benchmark<span>.</span>
            </h1>
            {active ? (
              <p>
                Use only the assigned inbox and a disposable test password. Your
                agent will report the result.
              </p>
            ) : (
              <>
                <p>
                  Can your agent create an account, verify its email and sign in
                  again? Give this prompt to Codex, Claude or another browser
                  agent connected to EachID.
                </p>
                <div className="bm-actions">
                  <CopyButton
                    label="Copy agent prompt"
                    className="bm-btn primary"
                    value={benchmarkPrompt}
                  />
                  <a className="bm-link" href="/docs#website-accounts">
                    Set up EachID <ArrowRight size={15} />
                  </a>
                </div>
              </>
            )}
          </div>
          <section
            className="bm-card practice-card"
            aria-label="Practice account"
          >
            <div className="practice-label">
              <strong>Practice account</strong>
              <small>{active ? "Exercise" : "Preview"}</small>
            </div>
            {active ? <Exercise key={id} id={id} /> : <Preview />}
          </section>
        </section>
        {!active && (
          <section className="bm-method">
            <h2>What counts as one login?</h2>
            <p>
              One journey includes registration, code retrieval from an EachID
              inbox, verification, sign-out and a fresh sign-in. Internal
              delivery excludes external email transit time.
            </p>
            <p>
              Your agent reports completion time, retries and any failed steps
              privately. Local runs are free and can run in parallel with
              separate inboxes. Cloud runs one task per user at a time and
              includes model, browser and proxy costs.
            </p>
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

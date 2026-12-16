import { BenchmarkStart } from "../components/benchmark-start";
import { BenchmarkResults } from "../components/benchmark-results";
import { benchmarkPrompt } from "../lib/benchmark";
import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { LockKeyhole, ArrowRight } from "lucide-react";
import { Exercise } from "../components/exercise";
import { useState } from "react";
import { SiteHeader, SiteFooter } from "../components/site-chrome";
import { CopyButton } from "../components/agent-setup";
import { publicHead, structuredData, publisher } from "../seo";
import css from "../browser.css?url";

const title = "AI Agent Login Benchmark";
const description =
  "Explore EachID Cloud login times and form readiness. Run your own private signup, verification and sign-in test.";
export const Route = createFileRoute("/benchmark")({
  validateSearch: (s): { id?: string; manual?: 1 } =>
    typeof s.id === "string"
      ? { id: s.id }
      : String(s.manual) === "1"
        ? { manual: 1 }
        : {},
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
  const { id, manual: resume } = Route.useSearch();
  // Every query string gets the same prerendered public preview. Match it
  // on the first render before opening a private exercise or resuming sign-in.
  const hydrated = useHydrated();
  const active = hydrated && id !== undefined;
  const [manualRequested, setManual] = useState(!!resume);
  const manual = hydrated && manualRequested;
  return (
    <div className="public-site bm-site">
      <SiteHeader />
      <main className="bm-wrap">
        {!active && <BenchmarkResults />}
        <section className="bm-hero" id="try">
          <div>
            {active ? (
              <>
                <small className="bm-tag">
                  <LockKeyhole size={16} /> Private exercise
                </small>
                <h1>
                  Login test<span>.</span>
                </h1>
                <p>
                  Use only the assigned inbox and a disposable password. Your
                  results stay in your workspace.
                </p>
              </>
            ) : (
              <>
                <small className="bm-tag">
                  <LockKeyhole size={15} /> Private benchmark
                </small>
                <h2>
                  Try it yourself<span>.</span>
                </h2>
                <p>
                  Copy the prompt into your connected agent or try the same
                  steps in your browser. Your results stay private and never
                  change the averages above.
                </p>
                <div className="bm-actions">
                  <CopyButton
                    label="Copy agent prompt"
                    className="bm-btn primary"
                    value={benchmarkPrompt}
                    feedback="Paste into your agent"
                  />
                  <button
                    className="bm-btn"
                    aria-expanded={manual}
                    aria-controls="practice"
                    onClick={() => setManual(!manual)}
                  >
                    {manual ? "Show preview" : "Run manually"}
                  </button>
                </div>
                <a className="bm-link" href="/docs#website-accounts">
                  Set up EachID <ArrowRight size={15} />
                </a>
              </>
            )}
          </div>
          <section
            id="practice"
            className="bm-card practice-card"
            aria-label="Practice account"
            data-ph-no-capture=""
          >
            <div className="practice-label">
              <strong>Practice account</strong>
              <small>
                {active ? "Exercise" : manual ? "Local" : "Preview"}
              </small>
            </div>
            {active ? (
              <Exercise key={id} id={id} />
            ) : manual ? (
              <BenchmarkStart />
            ) : (
              <Preview />
            )}
          </section>
        </section>
        {!active && (
          <section className="bm-method">
            <h2>What counts as one login?</h2>
            <p>
              Register, verify the email code, sign out and sign back in. Your
              agent reports timings and retries. Local tests are free. Cloud
              task reports show how many credits each run used.
            </p>
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

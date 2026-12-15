import { useState } from "react";
import { ArrowDown, ChartNoAxesColumn, Plus } from "lucide-react";
import {
  logins,
  durations,
  forms,
  readyTimes,
  mean,
  successfulChecks,
  totalChecks,
  phases,
} from "../lib/benchmark-results";

function LoginTimes() {
  const [byStep, setByStep] = useState(false);
  const values = byStep ? phases.map((p) => p.seconds) : durations;
  const ceiling = byStep ? 12 : 36;
  return (
    <article className="bm-figure">
      <div className="bm-figure-head">
        <h2>Cloud login time</h2>
        <div className="bm-choose" role="group" aria-label="Group login times">
          <button
            type="button"
            aria-pressed={!byStep}
            onClick={() => setByStep(false)}
          >
            Runs
          </button>
          <button
            type="button"
            aria-pressed={byStep}
            onClick={() => setByStep(true)}
          >
            Steps
          </button>
        </div>
      </div>
      <p className="bm-metric">
        <strong>
          {mean(durations).toFixed(2)}
          <span> s</span>
        </strong>{" "}
        average
      </p>
      <div className="bm-plot" aria-hidden="true">
        {[0, 1, 2, 3].map((n) => (
          <div
            key={n}
            className="bm-rule"
            style={{ bottom: (n * 100) / 3 + "%" }}
          >
            <span>{(n * ceiling) / 3}s</span>
          </div>
        ))}
        {values.map((value, index) => (
          <div key={index} className="bm-slot">
            <div
              className="bm-column"
              style={{ height: (value * 100) / ceiling + "%" }}
            >
              <span>{value.toFixed(byStep ? 2 : 1)}</span>
            </div>
            <span>
              {byStep
                ? ["Sign up", "Verify", "Sign out", "Sign in"][index]
                : String(index + 1).padStart(2, "0")}
            </span>
          </div>
        ))}
      </div>
      <p className="bm-caption">
        {byStep
          ? "Average time per step. Total time also includes transitions."
          : "The fastest run took " +
            Math.min(...durations).toFixed(2) +
            " s. " +
            durations.filter((t) => t < 30).length +
            " of " +
            logins.length +
            " finished in under 30 seconds."}
      </p>
    </article>
  );
}

function FormReadiness() {
  return (
    <article className="bm-figure">
      <div className="bm-figure-head">
        <h2>Form readiness</h2>
        <small aria-hidden="true">Local</small>
      </div>
      <p className="bm-metric">
        <strong>
          {successfulChecks.length}
          <span> / {totalChecks}</span>
        </strong>{" "}
        ready
      </p>
      <div className="bm-checks" aria-hidden="true">
        {forms.map(({ name, ms }) => {
          const ready = readyTimes(ms);
          return (
            <div key={name}>
              <div className="bm-form-row">
                {name}
                <span>
                  {ready.length}/{ms.length}
                </span>
              </div>
              <div className="bm-strip" aria-hidden="true">
                {ms.map((v, i) => (
                  <span
                    key={i}
                    data-ready={v !== null}
                    title={
                      "Check " +
                      (i + 1) +
                      " · " +
                      (v === null ? "Timed out" : v + " ms")
                    }
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="bm-caption">
        The form and widget appeared in{" "}
        {(mean(successfulChecks) / 1000).toFixed(2)} s on average. Checks ended
        before solving a challenge.
      </p>
    </article>
  );
}

export function BenchmarkResults() {
  return (
    <section className="bm-results" aria-labelledby="benchmark-title">
      <div className="bm-tag" aria-hidden="true">
        <ChartNoAxesColumn size={18} /> EachID Cloud <span> / </span>
        <time dateTime="2026-12-14">Dec 14, 2026</time>
      </div>
      <h1 id="benchmark-title">
        AI Agent Login Benchmark<span>.</span>
      </h1>
      <div className="bm-lead">
        <p>
          EachID Cloud completed <strong>all {logins.length} logins</strong> in
          the final test series with{" "}
          <strong>
            {logins.every((run) => run[5] === 0)
              ? "zero"
              : logins.reduce((total, run) => total + run[5], 0)}{" "}
            form retries
          </strong>
          .
        </p>
        <a href="/benchmark#try" className="bm-link">
          Run your own test <ArrowDown size={15} />
        </a>
      </div>
      <div className="bm-figures">
        <LoginTimes />
        <FormReadiness />
      </div>
      <details className="bm-evidence">
        <summary>
          Methodology and results <Plus size={17} />
        </summary>
        <p>
          On December 14, 2026, at EachID’s practice site, the agent registered,
          verified a code from its inbox, signed out and signed back in using a
          fresh browser session. The timer includes internal mail delivery. Two
          setup attempts preceded the ten measured runs. One failed and one was
          cancelled.
        </p>
        <p>
          Separately, we checked three public demo forms ten times each in a
          local browser. We timed how long it took to check the fields and see
          the challenge widget. One check timed out. The average covers the 29
          ready forms.
        </p>
        <div className="bm-tables">
          <table>
            <caption>Cloud login times</caption>
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Elapsed</th>
                <th scope="col">Form retries</th>
              </tr>
            </thead>
            <tbody>
              {logins.map((run, index) => (
                <tr key={index}>
                  <th scope="row">{index + 1}</th>
                  <td>{run[0].toFixed(2)} s</td>
                  <td>{run[5]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <table>
              <caption>Mean time per step</caption>
              <thead>
                <tr>
                  <th scope="col">Step</th>
                  <th scope="col">Time</th>
                </tr>
              </thead>
              <tbody>
                {phases.map((p) => (
                  <tr key={p.name}>
                    <th scope="row">{p.name}</th>
                    <td>{p.seconds.toFixed(2)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table>
              <caption>Local form checks</caption>
              <thead>
                <tr>
                  <th scope="col">Form</th>
                  <th scope="col">Ready</th>
                  <th scope="col">Mean</th>
                </tr>
              </thead>
              <tbody>
                {forms.map((f) => (
                  <tr key={f.name}>
                    <th scope="row">{f.name}</th>
                    <td>
                      {f.ms.filter(Boolean).length}/{f.ms.length}
                    </td>
                    <td>{(mean(readyTimes(f.ms)) / 1000).toFixed(3)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </section>
  );
}

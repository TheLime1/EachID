import { useEffect, useState } from "react";
import {
  ArrowDown, ArrowUpRight, ChartNoAxesColumn, ChevronLeft, ChevronRight,
  Pause, Play, Plus,
} from "lucide-react";
import {
  durations, forms, readyTimes, mean, successfulChecks, phases,
} from "../lib/benchmark-results";
import { ChallengePreview } from "./challenge-preview";

function LoginTimes() {
  return (
    <article className="bm-figure">
      <div className="bm-figure-head">
        <h2>Cloud login time</h2>
      </div>
      <p className="bm-metric">
        <strong>{mean(durations).toFixed(2)}<span> s</span></strong> average
      </p>
      <div className="bm-plot" aria-hidden="true">
        {[0, 4, 8, 12].map((seconds) => (
          <div key={seconds} className="bm-rule" style={{ bottom: seconds * 100 / 12 + "%" }}>
            <span>{seconds}s</span>
          </div>
        ))}
        {phases.map(({ name, seconds }, i) => (
          <div key={name} className="bm-slot">
            <div className="bm-column" style={{ height: seconds * 100 / 12 + "%" }}>
              <span>{seconds.toFixed(2)}</span>
            </div>
            <span>{["Sign up", "Verify", "Sign out", "Sign in"][i]}</span>
          </div>
        ))}
      </div>
      <p className="bm-caption">
        Bars show the average time per step. The total includes transitions between steps.
      </p>
    </article>
  );
}

function FormReadiness() {
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<"playing" | "paused" | "manual">("manual");
  const playing = mode === "playing";
  const form = forms[index];

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setMode(motion.matches ? "manual" : "playing");
    update();
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % forms.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [playing]);

  function move(direction: number) {
    setMode("manual");
    setIndex((i) => (i + direction + forms.length) % forms.length);
  }

  return (
    <section className="bm-figure bm-gallery" aria-roledescription="carousel" aria-label="CAPTCHA demos">
      <div className="bm-figure-head">
        <h2>CAPTCHA demos</h2>
        <div className="bm-controls">
          <button type="button" aria-label="Previous demo" onClick={() => move(-1)}>
            <ChevronLeft size={17} />
          </button>
          <button type="button" aria-label={playing ? "Pause slideshow" : "Play slideshow"}
            onClick={() => setMode(playing ? "paused" : "playing")}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button type="button" aria-label="Next demo" onClick={() => move(1)}>
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="bm-stage" data-paused={mode === "paused"}>
        <ChallengePreview key={form.scene} scene={form.scene} />
      </div>
      <div className="bm-slide-meta" aria-live={playing ? "off" : "polite"} aria-atomic="true">
        <a href={form.demo} target="_blank" rel="noreferrer">
          {form.name} <ArrowUpRight size={15} />
        </a>{" "}
        <span>{mean(readyTimes(form.ms)).toFixed(0)} ms</span>
      </div>
      <div className="bm-progress" aria-hidden="true">
        {forms.map((item, i) => <span key={item.name} data-active={i === index} />)}
      </div>
      <p className="bm-caption">
        The time shown is the average wait for the form and widget to appear. Challenge animations are illustrative.
      </p>
    </section>
  );
}

export function BenchmarkResults() {
  return (
    <section className="bm-results" aria-labelledby="benchmark-title">
      <div className="bm-tag" aria-hidden="true">
        <ChartNoAxesColumn size={18} /> EachID Cloud
      </div>
      <h1 id="benchmark-title">
        AI Agent Login Benchmark<span>.</span>
      </h1>
      <div className="bm-lead">
        <p>From signup to a fresh sign-in, including email verification.</p>
        <a href="/benchmark#try" className="bm-link">
          Run your own test <ArrowDown size={15} />
        </a>
      </div>
      <div className="bm-figures">
        <LoginTimes />
        <FormReadiness />
      </div>
      <details className="bm-evidence">
        <summary>Methodology and results <Plus size={17} /></summary>
        <p>
          On EachID’s practice site, the agent registered, verified an email code,
          signed out and signed back in using a fresh browser session. The average
          covers completed logins and includes mail delivery.
        </p>
        <p>
          In a separate local browser test, we checked the form fields and waited
          for the CAPTCHA widget to appear. This took {(mean(successfulChecks) / 1000).toFixed(2)} s
          on average, excluding one timeout. The test ended before solving or submitting
          a challenge. The gallery pairs screenshots from the demos with illustrations.
        </p>
        <div className="bm-tables">
          <table>
            <caption>Mean time per step</caption>
            <thead><tr><th scope="col">Step</th><th scope="col">Time</th></tr></thead>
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
            <caption>Local form readiness</caption>
            <thead><tr><th scope="col">Demo</th><th scope="col">Mean</th></tr></thead>
            <tbody>
              {forms.map((f) => (
                <tr key={f.name}>
                  <th scope="row"><a href={f.demo}>{f.name}</a></th>
                  <td>{mean(readyTimes(f.ms)).toFixed(0)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

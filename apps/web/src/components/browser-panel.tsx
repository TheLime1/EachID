import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { workspaceRequest, productionApi } from "@eachid/sdk";
import {
  type BrowserRun,
  type Preferences,
  type BrowserTask,
  cost,
  summarize,
} from "@eachid/contracts/browser";
import { CopyButton } from "./agent-setup";
import { benchmarkPrompt } from "../lib/benchmark";
import type { Identity } from "./workspace-overview";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const usd = (n: number) => "$" + n.toFixed(6);
const seconds = (ms: number) => (ms / 1000).toFixed(2) + "s";
const titles = {
  benchmark: "Full login benchmark",
  signup: "Sign up",
  signin: "Sign in",
};
const phases = {
  signup: "Registration",
  verify: "Code retrieval and entry",
  logout: "Sign-out",
  signin: "Fresh sign-in",
  complete: "Complete",
};
function Report({ job }: { job: BrowserRun }) {
  const bill = cost(job.meter);
  return (
    <details className="bm-report">
      <summary>Timing and costs</summary>
      <p>
        {job.retries} retries ·{" "}
        {job.startedAt
          ? new Date(job.startedAt).toLocaleString()
          : "Waiting to start"}
      </p>
      {Object.entries(job.timings).map(([name, ms]) => (
        <p key={name}>
          {phases[name as keyof typeof phases]} · {seconds(ms)}
        </p>
      ))}
      {job.mode === "cloud" ? (
        <>
          <p>
            Model {usd(bill.model)} · Browser {usd(bill.browser)} · Proxy{" "}
            {usd(bill.proxy)}
          </p>
          <p>
            {job.meter.sessions.reduce((n, s) => n + s.mb, 0).toFixed(3)} MB ·{" "}
            {job.meter.calls.length} model calls · {job.meter.version}
          </p>
          {job.meter.calls.length > 0 && (
            <p>
              {job.meter.calls.reduce((n, c) => n + c.input, 0)} input tokens (
              {job.meter.calls.reduce((n, c) => n + c.cached, 0)} cached,{" "}
              {job.meter.calls.reduce((n, c) => n + c.writes, 0)} cache writes)
              {" · "}
              {job.meter.calls.reduce((n, c) => n + c.output, 0)} output tokens
              ({job.meter.calls.reduce((n, c) => n + c.reasoning, 0)} reasoning)
            </p>
          )}
          {job.meter.sessions.map((s, i) => {
            const group =
              job.task !== "benchmark"
                ? ["signup", "verify", "signin"]
                : s.phase === "signup"
                  ? ["signup", "verify", "logout"]
                  : ["signin"];
            const total = Object.entries(job.timings).reduce(
              (n, [k, v]) => n + (group.includes(k) ? v : 0),
              0,
            );
            return (
              <div key={i}>
                {group.map((k) => {
                  const ms = job.timings[k as keyof typeof job.timings];
                  if (!ms || !total) return null;
                  const share =
                    ((s.browser + s.proxy) * ms) / total +
                    job.meter.calls
                      .filter((c) => c.phase === k)
                      .reduce((n, c) => n + c.usd, 0);
                  return (
                    <p key={k}>
                      {phases[k as keyof typeof phases]} · {usd(share)}{" "}
                      estimated by duration
                    </p>
                  );
                })}
              </div>
            );
          })}
          <p>
            {bill.pending ? "Charges pending · " : ""}Recorded spend{" "}
            {usd(bill.total)}
          </p>
        </>
      ) : (
        <p>Local · No EachID charge</p>
      )}
    </details>
  );
}
export function BrowserPanel({ inboxes }: { inboxes: Identity[] }) {
  const { getToken } = useAuth(),
    client = useQueryClient();
  const call = <T,>(path: string, data?: unknown, method = "POST") =>
    workspaceRequest<T>(
      api,
      getToken,
      "/v1/" + path,
      data === undefined ? "GET" : method,
      data,
    );
  const { data, error } = useQuery({
    queryKey: ["browser"],
    queryFn: () => call<{ cloud: boolean; runs: BrowserRun[] }>("browser"),
    refetchInterval: (q) =>
      q.state.data?.runs.some((r) =>
        ["queued", "running", "paused"].includes(r.status),
      )
        ? 2000
        : 12000,
  });
  const prefs = useQuery({
    queryKey: ["browser-preferences"],
    queryFn: () => call<Preferences>("inboxes/preferences"),
  });
  const [identity, setIdentity] = useState(""),
    [count, setCount] = useState(1),
    [mode, setMode] = useState<BrowserRun["mode"]>("local"),
    [task, setTask] = useState<BrowserTask>("benchmark");
  const [website, setWebsite] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [failure, setFailure] = useState("");
  const [filter, setFilter] = useState("all");
  const runs = data?.runs ?? [],
    selected = runs.filter((j) => filter === "all" || j.mode === filter);
  const summary = summarize(selected);
  async function act(fn: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setFailure("");
    try {
      setNotice(await fn());
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Please try again");
    } finally {
      await Promise.all(
        ["browser", "browser-preferences", "inboxes"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      setBusy(false);
    }
  }
  async function create() {
    let ids = [identity];
    if (!identity) {
      const batch = await call<{
        results?: { id?: string; error?: string }[];
        needs?: string;
      }>("inboxes/provision", {
        service:
          task === "benchmark"
            ? "Benchmark"
            : new URL(website).hostname.replace(/^www\./, "").split(".")[0],
        count: task === "benchmark" ? count : 1,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!batch.results)
        throw Error(
          batch.needs === "choose_domain"
            ? "Choose a default domain below."
            : batch.needs === "explicit_names"
              ? "Choose an existing inbox or enable automatic naming."
              : "Connect GitHub or verify a domain in Domains first.",
        );
      ids = batch.results.map((r) => {
        if (!r.id) throw Error(r.error);
        return r.id;
      });
    }
    const results = await Promise.allSettled(
      ids.map((identityId) =>
        call<BrowserRun>("browser", {
          task,
          mode,
          identityId,
          website: task === "benchmark" ? undefined : website,
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    );
    const rejected = results.find((r) => r.status === "rejected");
    if (rejected) throw rejected.reason;
    setFilter("all");
    return mode === "local"
      ? "Open each exercise below in its own tab."
      : "Review and approve each Cloud task below.";
  }
  const pref = prefs.data;
  return (
    <main className="ws-panel bm-panel">
      <h1>Browser</h1>
      <p>
        Run your own agent or review Cloud tasks.{" "}
        <a className="bm-link" href="/benchmark">
          How the benchmark works ↗
        </a>
      </p>
      <form
        className="bm-card"
        onSubmit={(e) => {
          e.preventDefault();
          void act(create);
        }}
      >
        <div className="bm-actions">
          <button
            type="button"
            className="bm-btn"
            aria-pressed={mode === "local"}
            onClick={() => {
              setMode("local");
              setTask("benchmark");
            }}
          >
            Local · Free
          </button>
          <button
            type="button"
            className="bm-btn"
            aria-pressed={mode === "cloud"}
            disabled={!data?.cloud}
            onClick={() => setMode("cloud")}
          >
            Cloud{!data?.cloud && " · Coming soon"}
          </button>
        </div>
        {mode === "cloud" && (
          <label>
            Task
            <select
              value={task}
              onChange={(e) => setTask(e.target.value as BrowserTask)}
            >
              {Object.entries(titles).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {task !== "benchmark" && (
          <label>
            Authorized HTTPS page
            <input
              required
              type="url"
              pattern="https://.+"
              placeholder="https://example.com/login"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        )}
        <div className="bm-fields">
          <label>
            Inbox
            <select
              value={identity}
              required={task === "signin"}
              onChange={(e) => setIdentity(e.target.value)}
            >
              <option value="">
                {task === "signin"
                  ? "Choose a saved account"
                  : "Create a numbered inbox"}
              </option>
              {inboxes.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.email}
                </option>
              ))}
            </select>
          </label>
          {!identity && task === "benchmark" && (
            <label>
              Runs
              <input
                type="number"
                min={1}
                max={25}
                value={count}
                required
                onChange={(e) => setCount(Number(e.target.value))}
              />
            </label>
          )}
        </div>
        <div className="bm-actions">
          <button className="bm-btn primary" disabled={busy || !data}>
            {mode === "cloud" ? "Request approval" : "Prepare benchmark"}
          </button>
          <CopyButton
            className="bm-btn"
            label="Copy agent prompt"
            value={benchmarkPrompt}
          />
        </div>
      </form>
      {pref && (
        <details
          className="bm-prefs"
          open={(pref.domains.length > 1 && !pref.domain) || undefined}
        >
          <summary>
            Inbox settings ·{" "}
            {pref.domain ??
              (pref.domains.length > 1
                ? "Choose a domain"
                : (pref.domains[0] ?? "No domain"))}
          </summary>
          <form
            key={JSON.stringify(pref)}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void act(async () => {
                await call(
                  "inboxes/preferences",
                  {
                    domain: form.get("domain") || null,
                    automatic: form.has("automatic"),
                  },
                  "PATCH",
                );
                return "Inbox settings saved.";
              });
            }}
          >
            <label>
              Default domain
              <select name="domain" defaultValue={pref.domain ?? ""}>
                <option value="">Ask when several are available</option>
                {pref.domains.map((d) => (
                  <option key={d} value={d}>
                    {d === "eachid.email" ? pref.prefix + ".…@" + d : d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="automatic"
                defaultChecked={pref.automatic}
              />{" "}
              Automatically name new inboxes by service
            </label>
            <div className="bm-actions">
              <button className="bm-btn" disabled={busy}>
                Save preferences
              </button>
              <a className="bm-link" href="/workspace?view=Domains">
                Manage domains
              </a>
            </div>
          </form>
        </details>
      )}
      {(failure || error || prefs.error) && (
        <p role="alert">{failure || error?.message || prefs.error?.message}</p>
      )}
      <p role="status">{notice}</p>
      <div className="bm-history">
        <h2>Run history</h2>
        <select
          value={filter}
          aria-label="Filter runs"
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">All runs</option>
          <option value="local">Local</option>
          <option value="cloud">Cloud</option>
        </select>
      </div>
      {selected.length === 0 ? (
        <p>
          No runs yet. Prepare an exercise above or request one from your agent.
        </p>
      ) : (
        <>
          <div className="bm-stats">
            {[
              ["Successful", summary.success],
              ["Failed or cancelled", summary.failed],
              ["Completed / min", summary.perMinute.toFixed(2)],
              ...(selected.some((j) => j.mode === "cloud")
                ? [
                    ["Cloud spend", usd(summary.total)],
                    ["Failed or cancelled", usd(summary.wasted)],
                    [
                      "Per full login",
                      summary.pending
                        ? "Pending"
                        : summary.perLogin === null
                          ? "—"
                          : usd(summary.perLogin),
                    ],
                  ]
                : []),
            ].map(([name, n], i) => (
              <div key={i}>
                <small>{name}</small>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          <p className="bm-note">
            Latest {selected.length} runs · Throughput uses elapsed time across
            finished runs. {summary.pending ? "Some charges are pending." : ""}
          </p>
          {selected.map((j) => {
            const path = "browser/" + j.id;
            const active = ["running", "queued", "pending", "paused"].includes(
              j.status,
            );
            return (
              <article key={j.id} className="bm-card">
                <div className="bm-history">
                  <strong>{titles[j.task]}</strong>
                  <small className="bm-tag">
                    {j.mode} / {j.status}
                  </small>
                </div>
                <p>
                  {j.email} · {j.id.slice(0, 8)}
                </p>
                {j.task !== "benchmark" && (
                  <p>
                    <bdi>{j.target}</bdi>
                  </p>
                )}
                <p>
                  {j.reason ?? phases[j.phase]}{" "}
                  {j.endedAt &&
                    j.startedAt &&
                    " · " +
                      seconds(Date.parse(j.endedAt) - Date.parse(j.startedAt))}
                </p>
                {j.mode === "cloud" && j.status === "paused" && (
                  <div className="bm-actions">
                    <button
                      className="bm-btn"
                      disabled={busy}
                      onClick={() => {
                        const win = window.open("about:blank", "_blank");
                        if (!win) {
                          setFailure(
                            "Allow a new window to open the private browser.",
                          );
                          return;
                        }
                        win.opener = null;
                        void act(async () => {
                          try {
                            const result = await call<{ url: string }>(
                              path + "/handoff",
                              { resume: false },
                            );
                            win.location.replace(result.url);
                            return "Finish the private step, then resume here.";
                          } catch (e) {
                            win.close();
                            throw e;
                          }
                        });
                      }}
                    >
                      Open private browser
                    </button>
                    <button
                      className="bm-btn primary"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await call(path + "/handoff", { resume: true });
                          return "Task resumed.";
                        })
                      }
                    >
                      Resume
                    </button>
                    <p>
                      Browser time is billed during handoff. The five-minute job
                      timeout still applies.
                    </p>
                  </div>
                )}
                {j.mode === "cloud" && j.status === "pending" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(async () => {
                        await call(path + "/start", {
                          target: j.target,
                          identityId: j.identityId,
                          task: j.task,
                          approveVault: true,
                        });
                        return "Cloud task queued.";
                      });
                    }}
                  >
                    <label>
                      <input type="checkbox" required /> I authorize this site
                      and account, provider charges, and{" "}
                      {j.task === "benchmark"
                        ? "a disposable test password"
                        : j.task === "signup"
                          ? "saving this new login to Vault"
                          : "using the matching Vault login"}
                      .
                    </label>
                    <button className="bm-btn primary" disabled={busy}>
                      Approve and run
                    </button>
                  </form>
                )}
                <div className="bm-actions">
                  {j.mode === "local" && active && (
                    <a
                      className="bm-btn primary"
                      href={"/benchmark/run?id=" + j.id}
                      target="_blank"
                      rel="noopener"
                    >
                      Open exercise ↗
                    </a>
                  )}
                  {active && (
                    <button
                      className="bm-btn"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await call(path + "/cancel", {});
                          return "Task cancelled.";
                        })
                      }
                    >
                      Cancel
                    </button>
                  )}
                  {j.task === "benchmark" && !active && (
                    <button
                      className="bm-btn"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await call("browser", {
                            identityId: j.identityId,
                            mode: j.mode,
                            task: j.task,
                            idempotencyKey: crypto.randomUUID(),
                          });
                          return "Fresh exercise prepared.";
                        })
                      }
                    >
                      Reset exercise
                    </button>
                  )}
                </div>
                {j.startedAt && <Report job={j} />}
              </article>
            );
          })}
        </>
      )}
    </main>
  );
}

import { toast } from "sonner";
import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { workspaceRequest, productionApi } from "@eachid/sdk";
import { type BrowserRun, type Preferences, cost } from "@eachid/contracts/browser";
import { Choice } from "./collections";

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

export function InboxSettings() {
  const { getToken } = useAuth();
  const [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const prefs = useQuery({
    queryKey: ["browser-preferences"],
    queryFn: () =>
      workspaceRequest<Preferences>(api, getToken, "/v1/inboxes/preferences"),
  });
  const pref = prefs.data;
  const [choice, setChoice] = useState<string>();
  if (!pref)
    return prefs.error ? <p role="alert">{prefs.error.message}</p> : null;
  return (
    <section className="ws-card inbox-settings">
      <h2>Inbox defaults</h2>
      <form
        className="workspace-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          setSaving(true);
          try {
            const domain = choice ?? pref.domain;
            await workspaceRequest(
              api,
              getToken,
              "/v1/inboxes/preferences",
              "PATCH",
              {
                domain: domain === "ask" ? null : domain,
                automatic: values.has("automatic"),
              },
            );
            await prefs.refetch();
            setError("");
            toast.success("Inbox preferences saved");
          } catch (err) {
            setError(
              err instanceof Error ? err.message : "Could not save defaults.",
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <label>
          Default domain
          <Choice
            label="Default domain"
            value={choice ?? pref.domain ?? "ask"}
            onChange={setChoice}
            items={[
              { value: "ask", label: "Ask when several are available" },
              ...pref.domains.map((d) => ({
                value: d,
                label: d === "eachid.email" ? pref.prefix + ".…@" + d : d,
              })),
            ]}
          />
        </label>
        <label>
          <input
            type="checkbox"
            name="automatic"
            defaultChecked={pref.automatic}
          />
          Automatically number new inboxes
        </label>
        <button className="secondary" disabled={saving}>
          Save preferences
        </button>
        <span role="status">{error}</span>
      </form>
    </section>
  );
}

// Reached only from a scoped agent proposal. No job list or launch controls.
export function TaskReview({ id }: { id: string }) {
  const { getToken } = useAuth();
  const [failure, setFailure] = useState(""),
    [busy, setBusy] = useState(false);
  const call = <T,>(path: string, body?: unknown) =>
    workspaceRequest<T>(
      api,
      getToken,
      "/v1/" + path,
      body ? "POST" : "GET",
      body,
    );
  const job = useQuery({
    queryKey: ["task", id],
    queryFn: () => call<BrowserRun>("browser/" + id),
    refetchInterval: (q) => {
      const run = q.state.data;
      if (!run) return false;
      if (["queued", "running", "paused"].includes(run.status)) return 2500;
      // Stopped browsers can take another minute or two to report final costs.
      if (
        run.mode === "cloud" &&
        run.endedAt &&
        Date.now() - Date.parse(run.endedAt) < 5 * 60_000 &&
        cost(run.meter).pending
      )
        return 15_000;
      return false;
    },
  });
  async function act(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await action();
      await job.refetch();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }
  const j = job.data;
  if (!j)
    return (
      <p role="status" className="ws-panel">
        {job.error?.message ?? "Loading request…"}
      </p>
    );
  const path = "browser/" + id;
  const active = ["running", "paused", "queued", "pending"].includes(j.status);
  return (
    <section className="ws-panel bm-panel" aria-label="Private task review">
      {failure && <p role="alert">{failure}</p>}
      <article key={j.id} className="bm-card">
        <div className="bm-history">
          <strong>{titles[j.task]}</strong>
          <small className="bm-tag">
            {j.mode} / {j.status}
          </small>
        </div>
        <p>
          {j.email || "Deleted mailbox"} · {j.id.slice(0, 8)}
        </p>
        {j.target && (
          <p>
            <bdi>{j.target}</bdi>
          </p>
        )}
        <p>
          {j.status === "queued"
            ? "Waiting for a Cloud browser. Your tasks run one at a time and start automatically. You can cancel while waiting."
            : j.reason ?? phases[j.phase]}{" "}
          {j.endedAt &&
            j.startedAt &&
            " · " + seconds(Date.parse(j.endedAt) - Date.parse(j.startedAt))}
        </p>
        {j.mode === "cloud" && j.status === "paused" && (
          <div className="bm-actions">
            <button
              className="bm-btn"
              disabled={busy}
              onClick={() => {
                const win = window.open("about:blank", "_blank");
                if (!win) {
                  setFailure("Allow a new window to open the private browser.");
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
              Browser time is billed during handoff. The five-minute job timeout
              still applies.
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
            <p>
              EachID enters your{" "}
              {j.task === "signin"
                ? "saved Vault username and password"
                : j.task === "signup"
                  ? "email and a generated password"
                  : "email and a disposable password"}{" "}
              in a browser hosted by Browser Use. The model receives only the
              current step and available actions.
            </p>
            <p>
              {j.task === "benchmark"
                ? "EachID reads this benchmark’s verification email, marks it read and enters the code automatically."
                : "If the site asks for email verification, Cloud pauses so you can complete it privately. Cloud won’t read your mail."}
            </p>
            <label>
              <input type="checkbox" required /> I authorize this site and
              account, provider charges, and{" "}
              {j.task === "benchmark"
                ? "a disposable test password"
                : j.task === "signup"
                  ? "saving the new login to Vault if EachID can confirm which password was submitted"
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
              href={"/benchmark?id=" + j.id}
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
        </div>
        {j.startedAt && <Report job={j} />}
        {!active && j.mode === "cloud" && cost(j.meter).pending && (
          <div className="bm-actions">
            <button
              type="button"
              className="bm-btn"
              disabled={job.isFetching}
              onClick={() => void job.refetch()}
            >
              Refresh charges
            </button>
            {job.isRefetchError && <p role="alert">Couldn’t refresh charges.</p>}
          </div>
        )}
        <a className="bm-link" href="/workspace?view=Overview">
          Close review
        </a>
      </article>
    </section>
  );
}

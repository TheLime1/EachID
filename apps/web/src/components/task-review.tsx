import { toast } from "sonner";
import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { workspaceRequest, productionApi } from "@eachid/sdk";
import type { BrowserRun, BrowserTask, Preferences } from "@eachid/contracts/browser";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const seconds = (ms: number) => (ms / 1000).toFixed(2) + "s";
export const titles = {
  benchmark: "Full login benchmark",
  signup: "Sign up",
  signin: "Sign in",
};
type TaskSite = { task: BrowserTask; target?: string };

function taskSite({ task, target }: TaskSite) {
  if (task === "benchmark" || !target) return null;
  try {
    const url = new URL(target);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function taskName(job: TaskSite) {
  const site = taskSite(job);
  if (!site) return titles[job.task];
  return (job.task === "signup" ? "Sign up for " : "Sign in to ") + site.host;
}

// A remote favicon request would disclose a private task to the site or icon provider.
const siteIcons = new Map([
  ["chatgpt.com", "ChatGPT"],
  ["openai.com", "ChatGPT"],
  ["claude.ai", "Claude"],
  ["cursor.com", "Cursor"],
  ["jetbrains.com", "JetBrains"],
  ["opencode.ai", "OpenCode"],
]);
const accountIcons=new Map([
  ["google.com","google.ico"],["accounts.google.com","google.ico"],["steamcommunity.com","steam.svg"],
  ["store.steampowered.com","steam.svg"],["steampowered.com","steam.svg"],["github.com","github.svg"],
  ["reddit.com","reddit.svg"],["facebook.com","facebook.svg"],["discord.com","discord.svg"],
  ["notion.so","notion.svg"],["x.com","x.svg"],
]);
export function SiteLink({ job }: { job: TaskSite }) {
  const site = taskSite(job);
  if (!site)
    return (
      <span className="task-site" aria-hidden>
        {job.task === "benchmark" ? <img src="/favicon.svg" alt="" /> : "—"}
      </span>
    );
  const host = site.hostname.replace(/^www\./, "");
  const icon = siteIcons.get(host);
  const image = accountIcons.get(host);
  return (
    <a
      className="task-site"
      href={site.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={"Open " + site.host + " in a new tab"}
      title={"Open " + site.href}
    >
      {image ? <img src={"/images/accounts/"+image} alt="" /> : icon ? <span data-integration={icon} aria-hidden /> : host.charAt(0).toUpperCase()}
    </a>
  );
}

export const creditLabel = (value: number) =>
  value.toLocaleString() + (value === 1 ? " credit" : " credits");

const phases = {
  signup: "Registration",
  verify: "Code retrieval and entry",
  logout: "Sign-out",
  signin: "Fresh sign-in",
  complete: "Complete",
};
function Report({ job }: { job: BrowserRun }) {
  return (
    <details className="bm-report">
      <summary>Timing and credits</summary>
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
      <p>
        {job.mode === "local"
          ? "Local · No credits used"
          : job.creditsWaived
            ? "Credits waived"
            : creditLabel(job.credits) + " used"}
        {job.pendingCredits && " · Credits pending"}
      </p>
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
  if (!pref)
    return prefs.error ? <p role="alert">{prefs.error.message}</p> : null;
  return (
    <section className="ws-card inbox-settings">
      <h2>Mailbox numbering</h2>
      <p>
        Agents reuse a mailbox across different services when possible.
        Accounts on the same service get separate addresses.
      </p>
      <form
        className="workspace-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          setSaving(true);
          try {
            await workspaceRequest(
              api,
              getToken,
              "/v1/inboxes/preferences",
              "PATCH",
              {
                automatic: values.has("automatic"),
              },
            );
            await prefs.refetch();
            setError("");
            toast.success("Mailbox preferences saved");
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
          <input
            type="checkbox"
            name="automatic"
            disabled={saving}
            defaultChecked={pref.automatic}
          />
          Automatically number new mailboxes
        </label>
        <small>
          Use the service name and a number, like steam1 or steam2.
          Turn this off to let your agent choose a name. You can always specify one.
        </small>
        <button className="secondary" disabled={saving}>
          Save preferences
        </button>
        <span role="status">{error}</span>
      </form>
    </section>
  );
}

export function TaskReview({ id }: { id: string }) {
  const client = useQueryClient();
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
      // Stopped browsers can take another minute or two to report final usage.
      if (
        run.mode === "cloud" &&
        run.endedAt &&
        Date.now() - Date.parse(run.endedAt) < 5 * 60_000 &&
        run.pendingCredits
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
      toast.success(await action());
      void client.invalidateQueries({ queryKey: ["cloud"] });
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
          <div className="task-heading">
            <SiteLink job={j} />
            <strong>{taskName(j)}</strong>
          </div>
          <small className="bm-tag">
            {j.mode} / {j.status}
          </small>
        </div>
        <p>
          {j.email || "Deleted mailbox"} · {j.id.slice(0, 8)}
        </p>
        {j.accountId && (
          <p>Vault account <bdi>{j.accountLabel || "Unlabelled"}</bdi> · {j.accountId}</p>
        )}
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
        {j.mode === "cloud" && j.task === "signup" && !active && (
          <p role="status">
            {j.credentialSaved === true
              ? "Login saved to Vault."
              : j.credentialSaved === false
                ? "No login was saved. Check the site before trying again. Use Local for recovery if the account already exists."
                : "This older task has no save record. Check Vault before signing in."}
          </p>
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
              in a temporary Cloud browser. The model receives only the
              current step and available actions.
            </p>
            {j.task !== "benchmark" && (
              <p>
                Cloud automatically accepts the site’s required terms of service,
                privacy policy and license agreements, including updates.
              </p>
            )}
            <p>
              {j.task === "benchmark"
                ? "The benchmark has no Vault access. EachID reads this benchmark’s verification email, marks it read and enters the code automatically."
                : "Cloud won’t read your mail. If the site requires verification or another private step, the task fails and the browser closes. Use Local for sites that need your input."}
            </p>
            <p>
              Only successful Cloud tasks use credits. Failed and cancelled tasks cost no credits.
              There are no automatic overages.{" "}
              <a className="bm-link" href="/workspace?view=Usage">View usage</a>
            </p>
            <label>
              <input type="checkbox" required /> I authorize this site and
              account, credit use, and{" "}
              {j.task === "benchmark"
                ? "a disposable test password"
                : j.task === "signup"
                  ? "saving the confirmed login to Vault before marking this signup complete"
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
        {!active && j.mode === "cloud" && j.pendingCredits && (
          <div className="bm-actions">
            <button
              type="button"
              className="bm-btn"
              disabled={job.isFetching}
              onClick={() => void job.refetch()}
            >
              Refresh credits
            </button>
            {job.isRefetchError && <p role="alert">Couldn’t refresh credits.</p>}
          </div>
        )}
        <a className="bm-link" href={j.mode === "cloud" ? "/workspace?view=Cloud" : "/workspace?view=Overview"}>
          Close review
        </a>
      </article>
    </section>
  );
}

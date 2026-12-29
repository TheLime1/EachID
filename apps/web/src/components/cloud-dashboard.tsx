import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Bell,
  ChartColumn,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Clock,
  KeyRound,
  RefreshCw,
  X,
} from "lucide-react";
import { Popover } from "radix-ui";
import { toast } from "sonner";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import {
  type BrowserKeyStatus,
  type CloudNotice,
  type CloudSummary,
  type CloudUsage,
} from "@eachid/contracts/browser";
import { SiteLink, taskName, titles } from "./task-review";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const dateTime = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const review = (id: string) => ({ view: "Overview" as const, task: id });
const statusLabel = {
  running: "Running",
  queued: "Queued",
  pending: "Needs approval",
  failed: "Failed",
  success: "Succeeded",
  cancelled: "Cancelled",
  paused: "Stopping",
};

function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing may only allow preferences for the current page.
  }
}

// Persist only the latest seen timestamp and notification preference on this device.
export function CloudNav() {
  const { getToken, userId } = useAuth();
  const seenKey = "eachid.notifications.seen." + userId;
  const desktopKey = "eachid.notifications.desktop." + userId;
  const [seen, setSeen] = useState(() => preference(seenKey) ?? "");
  const [open, setOpen] = useState(false);
  const [desktop, setDesktop] = useState(() => preference(desktopKey) === "on");
  const last = useRef<string | undefined>(undefined);
  const supported =
    typeof Notification !== "undefined" &&
    typeof Notification.requestPermission === "function";
  const notices = useQuery({
    queryKey: ["cloud", "notices"],
    queryFn: () =>
      workspaceRequest<{ items: CloudNotice[] }>(
        api,
        getToken,
        "/v1/browser/notifications",
      ),
    refetchInterval: 30_000,
    refetchIntervalInBackground: desktop,
  });
  const latest = notices.data?.items[0]?.endedAt ?? "";
  const unreadItems = notices.data?.items.filter((n) => n.endedAt && n.endedAt > seen) ?? [];
  const unread = unreadItems.length;
  useEffect(() => {
    if (!notices.data) return;
    const previous = last.current;
    last.current = latest;
    if (previous === undefined || latest <= previous) return;
    const updates = notices.data.items.filter(
      (n) => n.endedAt && n.endedAt > previous,
    );
    const notice = updates[0];
    const message =
      updates.length === 1
        ? "Cloud · " + titles[notice.task] + " · " + statusLabel[notice.status]
        : updates.length + " Cloud tasks finished";
    const url =
      updates.length === 1
        ? "/workspace?view=Overview&task=" + notice.id
        : "/workspace?view=Cloud";
    toast(message, {
      action: { label: "View", onClick: () => location.assign(url) },
    });
    if (
      desktop &&
      supported &&
      Notification.permission === "granted" &&
      document.hidden
    ) {
      try {
        const alert = new Notification("EachID", {
          body: message,
          tag: "eachid-cloud",
        });
        alert.onclick = () => {
          window.focus();
          alert.close();
        };
      } catch {
        // Some browsers require a service worker. In-app alerts remain available.
      }
    }
  }, [desktop, latest, notices.data, supported]);

  async function changeDesktop() {
    if (!desktop) {
      try {
        if ((await Notification.requestPermission()) !== "granted") {
          toast.error("Enable notifications in your browser settings first.");
          return;
        }
      } catch {
        toast.error("Desktop notifications aren’t available in this browser.");
        return;
      }
    }
    remember(desktopKey, desktop ? "off" : "on");
    setDesktop(!desktop);
  }
  return (
    <>
      <Link
        className="secondary cloud-nav-link"
        to="/workspace"
        search={{ view: "BrowserUse" }}
        title="Cloud key"
        aria-label="Cloud key"
      >
        <KeyRound size={16} />
        <span>Cloud key</span>
      </Link>
      <Link
        className="secondary cloud-nav-link"
        to="/workspace"
        search={{ view: "Usage" }}
        title="Usage"
        aria-label="Usage"
      >
        <ChartColumn size={16} />
        <span>Usage</span>
      </Link>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          className="secondary cloud-bell"
          title="Cloud notifications"
          aria-label={"Cloud notifications, " + unread + " unread"}
        >
          <Bell size={16} />
          {unread > 0 && <b aria-hidden>{unread}</b>}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="ws-card cloud-alerts"
            align="end"
            sideOffset={10}
            collisionPadding={12}
            aria-label="Cloud notifications"
          >
            <div className="ws-card-heading">
              <h2>Cloud notifications</h2>
              <Popover.Close aria-label="Close notifications">
                <X size={17} />
              </Popover.Close>
            </div>
            <div className="cloud-alert-actions">
              {supported && (
                <button aria-pressed={desktop} onClick={changeDesktop}>
                  {desktop ? "Disable" : "Enable"} desktop alerts
                </button>
              )}
              <button
                disabled={!unread}
                onClick={() => {
                  setSeen(latest);
                  remember(seenKey, latest);
                }}
              >
                Mark all as read
              </button>
            </div>
            {supported && (
              <small>Desktop alerts work while this workspace is open.</small>
            )}
            {notices.error && (
              <p role="alert">Couldn’t refresh notifications.</p>
            )}
            {notices.isPending && <p role="status">Loading notifications…</p>}
            {notices.data && !unread && <p role="status">No unread notifications.</p>}
            {unreadItems.map((n) => (
              <Link
                key={n.id}
                to="/workspace"
                search={review(n.id)}
                data-unread
                onClick={() => setOpen(false)}
              >
                {n.status === "success" ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <CircleX size={16} />
                )}
                <span>
                  {taskName(n)} · {statusLabel[n.status]}
                  {n.endedAt && <small>{dateTime(n.endedAt)}</small>}
                </span>
              </Link>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

export function CloudDashboard() {
  const { getToken } = useAuth();
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["cloud", "tasks", page, status],
    queryFn: () =>
      workspaceRequest<CloudSummary>(
        api,
        getToken,
        "/v1/browser/cloud",
        "GET",
        undefined,
        new URLSearchParams({ page: String(page), status }),
      ),
    refetchInterval: (q) => (q.state.data?.active ? 5000 : 30_000),
  });
  const data = query.data;
  useEffect(() => {
    if (data && page > 1 && !data.items.length) setPage(page - 1);
  }, [data, page]);
  return (
    <main className="ws-panel cloud-dashboard">
      <div className="ws-page-heading">
        <h1>Cloud</h1>
        <button
          className="secondary"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={14} /> Refresh
        </button>
        <p>Review tasks from your agent. One browser runs at a time.</p>
      </div>
      <div className="bm-stats">
        <div>
          <small>Needs approval</small>
          <strong>{data?.pending ?? "—"}</strong>
        </div>
        <div>
          <small>Queued</small>
          <strong>{data?.queued ?? "—"}</strong>
        </div>
        <div>
          <small>Running</small>
          <strong>{data?.running ?? "—"} / 1</strong>
        </div>
      </div>
      <section className="ws-card" aria-label="Cloud tasks">
        <div className="ws-card-heading">
          <h2>Tasks</h2>
          <div className="bm-switch" role="group" aria-label="Task filter">
            {["all", "active", "finished"].map((value) => (
              <button
                key={value}
                aria-pressed={status === value}
                onClick={() => {
                  setStatus(value);
                  setPage(1);
                }}
              >
                {value[0].toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>
        </div>
        {query.error && <p role="alert">{query.error.message}</p>}
        {query.isPending && <p role="status">Loading Cloud tasks…</p>}
        {data && !data.total && (
          <div className="ws-empty">
            <Clock size={20} />
            {status === "all" ? (
              <>
                <p>
                  Ask your agent to run a Cloud signup, sign-in or benchmark.
                  Review its request here before a browser starts.
                </p>
                <a className="ws-link" href="/workspace?view=BrowserUse">
                  Connect Browser Use <ArrowUpRight size={14} />
                </a>
              </>
            ) : (
              <p>No {status} tasks.</p>
            )}
          </div>
        )}
        {data?.items.map((job) => (
          <article key={job.id} className="cloud-task" data-status={job.status}>
            <SiteLink job={job} />
            <Link to="/workspace" search={review(job.id)} className="cloud-review">
              <div>
                <strong>{taskName(job)}</strong>
                <small>{job.email || "Deleted mailbox"}</small>
              </div>
              <div>
                <span className="cloud-status">{statusLabel[job.status]}</span>
                <small>
                  {job.credentialSaved
                    ? "Login saved"
                    : (job.reason ?? dateTime(job.createdAt))}
                </small>
              </div>
              <div className="cloud-duration">
                {job.startedAt && job.endedAt
                  ? Math.max(0, Math.round((Date.parse(job.endedAt) - Date.parse(job.startedAt)) / 1000)) + "s"
                  : "—"}
              </div>
              <ChevronRight size={17} />
            </Link>
          </article>
        ))}
        {data && data.total > data.size && (
          <div className="cloud-pages">
            <button
              className="secondary"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={16} /> Previous
            </button>
            <small>
              {page} / {Math.ceil(data.total / data.size)}
            </small>
            <button
              className="secondary"
              disabled={page * data.size >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next <ChevronRight size={16} />
            </button>
          </div>
        )}
      </section>
      <p className="bm-note">
        Tasks stop if a site needs your input. Check the result before
        requesting another run.
      </p>
    </main>
  );
}

function useCloudUsage(month = "") {
  const { getToken } = useAuth();
  return useQuery({
    queryKey: ["cloud", "usage", month],
    queryFn: () =>
      workspaceRequest<CloudUsage>(
        api, getToken, "/v1/browser/usage", "GET", undefined,
        month ? new URLSearchParams({ month }) : undefined,
      ),
  });
}

export function BrowserKeyDashboard() {
  const { getToken, userId } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const queryKey = ["browser-key", userId];
  const path = "/v1/browser/key";
  const status = useQuery({
    queryKey,
    queryFn: () => workspaceRequest<BrowserKeyStatus>(api, getToken, path),
  });
  const data = status.data;
  async function update(remove = false) {
    if (busy) return;
    const apiKey = input.current?.value.trim();
    if (!remove && !apiKey) return setError("Enter your Browser Use API key.");
    setBusy(true);
    setError("");
    try {
      const next = await workspaceRequest<BrowserKeyStatus>(api, getToken, path,
        remove ? "DELETE" : "POST", remove ? undefined : { apiKey });
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, next);
      void client.invalidateQueries({ queryKey: ["cloud"] });
      toast.success(remove ? "Browser Use key removed." : "Browser Use connected.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update your key.");
    } finally {
      if (input.current) input.current.value = "";
      setBusy(false);
    }
  }
  return (
    <main className="ws-panel cloud-settings" data-ph-no-capture="" data-sentry-block="">
      <div className="ws-page-heading"><h1>Cloud key</h1></div>
      <section className="ws-card cloud-key" aria-label="Browser Use">
        <div className="ws-card-heading">
          <h2>Browser Use</h2>
          {data && <span role="status">{!data.enabled ? "Cloud disabled" :
            data.configured ? "Connected" : data.serverKey ? "Server key" : "Not connected"}</span>}
        </div>
        {status.isPending && <p role="status">Checking connection…</p>}
        {status.error && <p role="alert">{status.error.message}</p>}
        {data && <>
          {data.enabled ? <>
            <p>Connect your own Browser Use account to run Cloud tasks. Browser Use may charge for
              browser time and proxies, even if a task fails or you cancel it.</p>
            <a className="ws-link" href="https://cloud.browser-use.com/settings" target="_blank" rel="noreferrer">
              Get an API key <ArrowUpRight size={14} />
            </a>
          </> : <p>This server has Cloud turned off. Local tasks still work.</p>}
          {data.configured && <p>Replacing or removing the key stops queued tasks from starting with it.
            Running tasks may finish. Revoke the key at Browser Use to disable it everywhere.</p>}
          {data.serverKey && <p>Without a personal key, new tasks use the server key.</p>}
          <form onSubmit={e => { e.preventDefault(); void update(); }}>
            {data.enabled && <>
              <label htmlFor="browser-use-key">{data.configured ? "New Browser Use API key" : "Browser Use API key"}</label>
              <input ref={input} id="browser-use-key" type="password" autoComplete="off" spellCheck={false}
                required minLength={8} maxLength={512} disabled={busy} placeholder="Paste your key" />
              <small>The server encrypts your key and uses it to manage browsers. Never paste it into chat.</small>
            </>}
            {error && <p role="alert">{error}</p>}
            <div className="cloud-key-actions">
              {data.enabled && <button className="primary" disabled={busy} type="submit">
                {busy ? "Updating…" : data.configured ? "Replace key" : "Connect key"}
              </button>}
              {data.configured && <button className="secondary" type="button" disabled={busy}
                onClick={() => void update(true)}>Remove key</button>}
            </div>
          </form>
        </>}
      </section>
    </main>
  );
}

const sessionLabel = (n: number) => n.toLocaleString() + (n === 1 ? " session" : " sessions");
const utcDay = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const monthKey = (date: Date) => date.toISOString().slice(0, 7);
function offsetMonth(month: string, offset: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return monthKey(date);
}

function DailySessions({ data }: { data: CloudUsage }) {
  const byDay = new Map(data.daily.map(({ date, sessions }) => [date, sessions]));
  const count = Math.round((Date.parse(data.until) - Date.parse(data.from)) / 86_400_000);
  const days = Array.from({ length: count }, (_, index) => {
    const date = data.from.slice(0, 8) + String(index + 1).padStart(2, "0");
    return { date, sessions: byDay.get(date) ?? 0 };
  });
  const peak = Math.max(1, ...days.map((d) => d.sessions));
  const [selected, setSelected] = useState(() =>
    days.reduce((last, d, index) => d.sessions > 0 ? index : last, 0),
  );
  const selectedDay = days[selected];
  const label = ({ date, sessions }: (typeof days)[number]) =>
    utcDay(date) + " · " + sessionLabel(sessions);
  return (
    <figure className="session-chart" aria-label="Daily browser sessions">
      <figcaption>
        Daily sessions <span aria-live="polite">{label(selectedDay)}</span>
      </figcaption>
      <div className="session-bars">
        {days.map((day, index) => (
          <button
            key={day.date}
            type="button"
            aria-label={label(day)}
            aria-pressed={selected === index}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)}
            onFocus={() => setSelected(index)}
            onPointerEnter={() => setSelected(index)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const next = index + (event.key === "ArrowRight" ? 1 : -1);
              event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}
          >
            <span style={{ height: (day.sessions / peak) * 100 + "%" }} />
            {(index === 0 || (index + 1) % 7 === 0) && <small>{index + 1}</small>}
          </button>
        ))}
      </div>
    </figure>
  );
}

export function UsageDashboard() {
  const [month, setMonth] = useState("");
  const usage = useCloudUsage(month);
  const data = usage.data;
  const current = monthKey(new Date());
  const period = month || data?.from.slice(0, 7) || current;
  const historical = period < current;
  return (
    <main className="ws-panel cloud-usage">
      <div className="ws-page-heading">
        <h1>Usage</h1>
        <button
          className="secondary"
          onClick={() => void usage.refetch()}
          disabled={usage.isFetching}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      <section className="ws-card" aria-label="Monthly Cloud usage">
        <div className="ws-card-heading">
          <h2>
            {new Date(period + "-01T00:00:00Z").toLocaleString(undefined, {
              month: "long", year: "numeric", timeZone: "UTC",
            })}
          </h2>
          <div className="cloud-month" role="group" aria-label="Usage month">
            <button
              className="secondary"
              aria-label="Previous month"
              disabled={period <= "2020-01"}
              onClick={() => setMonth(offsetMonth(period, -1))}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              className="secondary"
              aria-label="Next month"
              disabled={!historical}
              onClick={() => {
                const next = offsetMonth(period, 1);
                setMonth(next >= current ? "" : next);
              }}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        {usage.error && <p role="alert">{usage.error.message}</p>}
        {usage.isPending && <p role="status">Loading Cloud usage…</p>}
        {data && (
          <>
            <div className="cloud-balance">
              <strong>{sessionLabel(data.sessions)}</strong>
              <span>{data.modelCalls} model calls</span>
              {data.pending && <small role="status">Usage pending</small>}
            </div>
            <DailySessions key={data.from} data={data} />
            <p>
              {data.started} tasks started · {data.succeeded} succeeded ·{" "}
              {data.failed} failed · {data.cancelled} cancelled
            </p>
          </>
        )}
      </section>
      <p className="bm-note">
        Days start at 00:00 UTC. Check Browser Use for actual charges, including failed and cancelled runs.
      </p>
    </main>
  );
}

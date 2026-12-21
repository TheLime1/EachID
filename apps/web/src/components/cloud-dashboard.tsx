import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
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
  CreditCard,
  RefreshCw,
  X,
} from "lucide-react";
import { Popover } from "radix-ui";
import { toast } from "sonner";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import {
  monthlyCloudCredits,
  type CloudNotice,
  type CloudSummary,
  type CloudUsage,
} from "@eachid/contracts/browser";
import { SiteLink, creditLabel, taskName, titles } from "./task-review";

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
  const unread =
    notices.data?.items.filter((n) => n.endedAt && n.endedAt > seen).length ??
    0;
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
        className="secondary cloud-billing-link"
        to="/workspace"
        search={{ view: "Billing" }}
        title="Billing"
        aria-label="Billing"
      >
        <CreditCard size={16} />
        <span>Billing</span>
      </Link>
      <Link
        className="secondary cloud-billing-link"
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
            {notices.data?.items.length === 0 && <p>No finished tasks yet.</p>}
            {notices.data?.items.map((n) => (
              <Link
                key={n.id}
                to="/workspace"
                search={review(n.id)}
                data-unread={!!n.endedAt && n.endedAt > seen}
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
                <a className="ws-link" href="/docs#local-or-cloud">
                  Set up Cloud <ArrowUpRight size={14} />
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
              <div className="cloud-credits">
                {job.startedAt ? creditLabel(job.credits) : "—"}
                {job.pendingCredits && <small>Pending</small>}
                {job.creditsWaived && <small>Waived</small>}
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

const planNames: Record<CloudUsage["plan"], string> = {
  complimentary: "Cloud · Complimentary",
  active: "Cloud · Active",
  inactive: "Cloud · Inactive",
  unlinked: "Local · Free",
  unavailable: "Cloud unavailable",
  unknown: "Couldn’t verify subscription",
};

function useCloudUsage(month = "", billing = false) {
  const { getToken } = useAuth();
  return useQuery({
    queryKey: ["cloud", "usage", month, billing],
    queryFn: () =>
      workspaceRequest<CloudUsage>(
        api, getToken, "/v1/browser/usage", "GET", undefined,
        month ? new URLSearchParams({ month }) : billing ? new URLSearchParams({details:"billing"}) : undefined,
      ),
  });
}

export function BillingDashboard() {
  const { getToken } = useAuth();
  const usage = useCloudUsage("",true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkout, setCheckout] = useState<string>();
  async function check() {
    setBusy(true);
    setError("");
    setCheckout(undefined);
    try {
      const status = await workspaceRequest<{
        active: boolean;
        checkout?: string;
      }>(api, getToken, "/v1/browser/subscription", "POST", {});
      setCheckout(status.checkout);
      if (status.active) toast.success("Cloud is active");
      await usage.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check your subscription.");
    } finally {
      setBusy(false);
    }
  }
  const data = usage.data;
  return (
    <main className="ws-panel cloud-billing" data-ph-no-capture="">
      <div className="ws-page-heading">
        <h1>Billing</h1>
        <Link className="secondary" to="/workspace" search={{ view: "Usage" }}>
          View usage <ChevronRight size={15} />
        </Link>
      </div>
      {usage.error && <p role="alert">{usage.error.message}</p>}
      {usage.isPending && <p role="status">Loading your plan…</p>}
      {data && (
        <section className="ws-card cloud-plan" aria-label="Cloud subscription">
          <div className="ws-card-heading">
            <h2>{planNames[data.plan]}</h2>
            <CreditCard size={18} />
          </div>
          {data.plan === "complimentary" ? (
            <dl className="plan-details">
              <div><dt>Plan</dt><dd>Complimentary Cloud</dd></div>
              <div><dt>Payment method</dt><dd>No card required</dd></div>
              <div><dt>Renewal</dt><dd>No scheduled payments</dd></div>
            </dl>
          ) : data.plan === "unavailable" ? (
            <p>Checkout is temporarily unavailable. You can still review your usage.</p>
          ) : (
            <>
              <div className="billing-price">
                <strong>$9</strong> / month
              </div>
              <p>EachID Cloud includes {monthlyCloudCredits} credits per UTC calendar month.</p>
              {data.plan === "unlinked" ? (
                <p>
                  Use your verified EachID email at checkout. Check your
                  subscription after checkout to activate Cloud.
                </p>
              ) : (
                <>
                  {data.plan === "active" && (
                    <dl className="plan-details">
                      <div>
                        <dt>Last payment method</dt>
                        <dd>{data.cardLast4 ? "Card ending in " + data.cardLast4 : "View in billing portal"}</dd>
                      </div>
                      <div>
                        <dt>{data.cancelAtPeriodEnd ? "Access ends" : "Renews on"}</dt>
                        <dd>{(data.cancelAtPeriodEnd ? data.periodEnd : data.nextPaymentAt)
                          ? new Date((data.cancelAtPeriodEnd ? data.periodEnd : data.nextPaymentAt)!).toLocaleDateString(undefined, {dateStyle:"long"})
                          : "View in billing portal"}</dd>
                      </div>
                      <div><dt>Automatic renewal</dt><dd>{data.cancelAtPeriodEnd == null ? "View in billing portal" : data.cancelAtPeriodEnd ? "Off" : "On"}</dd></div>
                    </dl>
                  )}
                  <a
                    className="ws-link"
                    href={data.manageUrl ?? "https://whop.com/orders/"}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage subscription <ArrowUpRight size={15} />
                  </a>
                </>
              )}
              {checkout && data.plan === "unlinked" && (
                <p role="status">
                  No active subscription found. If you just paid, check again before subscribing.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="cloud-plan-actions">
                {checkout && data.plan === "unlinked" && !busy && (
                  <a
                    className="primary"
                    href={checkout}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Subscribe to Cloud <ArrowUpRight size={15} />
                  </a>
                )}
                <button
                  className={checkout ? "secondary" : "primary"}
                  onClick={check}
                  disabled={busy}
                >
                  {busy ? "Checking…" : checkout ? "Check again" : "Check subscription"}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </main>
  );
}

const utcDay = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const monthKey = (date: Date) => date.toISOString().slice(0, 7);
function offsetMonth(month: string, offset: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return monthKey(date);
}

function DailyCredits({ data }: { data: CloudUsage }) {
  const byDay = new Map(data.daily.map(({ date, credits }) => [date, credits]));
  const count = Math.round((Date.parse(data.until) - Date.parse(data.from)) / 86_400_000);
  const days = Array.from({ length: count }, (_, index) => {
    const date = data.from.slice(0, 8) + String(index + 1).padStart(2, "0");
    return { date, credits: byDay.get(date) ?? 0 };
  });
  const peak = Math.max(1, ...days.map((d) => d.credits));
  const [selected, setSelected] = useState(() =>
    days.reduce((last, d, index) => d.credits > 0 ? index : last, 0),
  );
  const selectedDay = days[selected];
  const label = ({ date, credits }: (typeof days)[number]) =>
    utcDay(date) + " · " + creditLabel(credits);
  return (
    <figure className="credit-chart" aria-label="Daily credit usage">
      <figcaption>
        Daily credits <span aria-live="polite">{label(selectedDay)}</span>
      </figcaption>
      <div className="credit-bars">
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
            <span style={{ height: (day.credits / peak) * 100 + "%" }} />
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
              {!historical && data.creditsIncluded != null && data.creditsRemaining != null ? (
                <>
                  <strong>{creditLabel(data.creditsRemaining)} left</strong>
                  <span>{data.creditsUsed} / {data.creditsIncluded} used</span>
                  <progress
                    aria-label="Monthly credits used"
                    max={data.creditsIncluded}
                    value={data.creditsUsed}
                  />
                  <small>Resets {utcDay(data.until)} at 00:00 UTC. No automatic overages.</small>
                </>
              ) : (
                <>
                  <strong>{creditLabel(data.creditsUsed)} used</strong>
                  {!historical && data.plan === "complimentary" && <span>No monthly limit</span>}
                </>
              )}
              {data.pending && <small role="status">Credits pending</small>}
            </div>
            <DailyCredits key={data.from} data={data} />
            <p>
              {data.started} tasks started · {data.succeeded} succeeded ·{" "}
              {data.failed} failed · {data.cancelled} cancelled
            </p>
          </>
        )}
      </section>
      <p className="bm-note">
        Days start at 00:00 UTC. Only successful Cloud tasks use credits. Failed and cancelled tasks are free.
      </p>
    </main>
  );
}

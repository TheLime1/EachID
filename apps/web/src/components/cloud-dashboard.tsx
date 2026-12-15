import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Bell,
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
  cost,
  credits,
  monthlyCloudCredits,
  type CloudNotice,
  type CloudSummary,
  type CloudUsage,
} from "@eachid/contracts/browser";
import { titles } from "./task-review";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const money = (value: number) => "$" + value.toFixed(6);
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
        search={{ view: "Overview", plan: "cloud" }}
        title="Billing and usage"
        aria-label="Billing and usage"
      >
        <CreditCard size={16} />
        <span>Billing & usage</span>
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
                  {titles[n.task]} · {statusLabel[n.status]}
                  {n.endedAt && <small>{dateTime(n.endedAt)}</small>}
                </span>
              </Link>
            ))}
            <div className="cloud-alert-actions">
              <button
                disabled={!unread}
                onClick={() => {
                  setSeen(latest);
                  remember(seenKey, latest);
                }}
              >
                Mark all as read
              </button>
              {supported && (
                <button aria-pressed={desktop} onClick={changeDesktop}>
                  {desktop ? "Disable" : "Enable"} desktop alerts
                </button>
              )}
            </div>
            {supported && (
              <small>Desktop alerts work while this workspace is open.</small>
            )}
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
        {data?.items.map((job) => {
          const bill = cost(job.meter);
          return (
            <Link
              to="/workspace"
              search={review(job.id)}
              key={job.id}
              className="cloud-task"
              data-status={job.status}
            >
              <div>
                <strong>{titles[job.task]}</strong>
                {job.target && job.task !== "benchmark" && (
                  <span> · {new URL(job.target).hostname}</span>
                )}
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
              <div className="cloud-cost">
                {job.startedAt ? credits(job.meter) + " credits" : "—"}
                <small>
                  {bill.pending
                    ? "Pending"
                    : job.startedAt
                      ? money(bill.total)
                      : "No usage"}
                </small>
              </div>
              <ChevronRight size={17} />
            </Link>
          );
        })}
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

export function BillingDashboard() {
  const { getToken } = useAuth();
  const usage = useQuery({
    queryKey: ["cloud", "usage"],
    queryFn: () =>
      workspaceRequest<CloudUsage>(api, getToken, "/v1/browser/usage"),
  });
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
      setError(
        e instanceof Error ? e.message : "Could not check your subscription.",
      );
    } finally {
      setBusy(false);
    }
  }
  const data = usage.data;
  return (
    <div className="ws-panel cloud-billing">
      <div className="ws-page-heading">
        <h1>Billing & usage</h1>
        <Link className="secondary" to="/workspace" search={{ view: "Cloud" }}>
          Cloud tasks <ChevronRight size={15} />
        </Link>
      </div>
      {usage.error && <p role="alert">{usage.error.message}</p>}
      {usage.isPending && <p role="status">Loading your plan…</p>}
      {data && (
        <div className="billing-grid">
          <section
            className="ws-card cloud-plan"
            aria-label="Cloud subscription"
          >
            <div className="ws-card-heading">
              <h2>{planNames[data.plan]}</h2>
              <CreditCard size={18} />
            </div>
            {data.plan === "complimentary" ? (
              <p>Cloud is included with your account.</p>
            ) : data.plan === "unavailable" ? (
              <p>
                Checkout is temporarily unavailable. You can still review past
                usage.
              </p>
            ) : (
              <>
                <p>EachID Cloud · $9 / month · {monthlyCloudCredits} credits</p>
                {data.plan === "unlinked" ? (
                  <p>
                    Use your verified EachID email on Whop. Check your
                    subscription after checkout to activate Cloud.
                  </p>
                ) : (
                  <a
                    className="ws-link"
                    href="https://whop.com/orders/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage on Whop <ArrowUpRight size={15} />
                  </a>
                )}
                {checkout && data.plan === "unlinked" && (
                  <p role="status">
                    No active subscription found. If you just paid, check again
                    before subscribing.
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
                      Subscribe on Whop <ArrowUpRight size={15} />
                    </a>
                  )}
                  <button
                    className={checkout ? "secondary" : "primary"}
                    onClick={check}
                    disabled={busy}
                  >
                    {busy
                      ? "Checking…"
                      : checkout
                        ? "Check again"
                        : "Check subscription"}
                  </button>
                </div>
              </>
            )}
          </section>
          <section className="ws-card" aria-label="Monthly Cloud usage">
            <div className="ws-card-heading">
              <h2>
                {new Date(data.from).toLocaleString(undefined, {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                })}{" "}
                usage
              </h2>
              <button
                className="secondary"
                onClick={() => void usage.refetch()}
                disabled={usage.isFetching}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
            {data.creditsIncluded != null && data.creditsRemaining != null ? (
              <div className="cloud-balance">
                <strong>{data.creditsRemaining} credits left</strong>
                <span>
                  {data.creditsUsed} / {data.creditsIncluded} used
                </span>
                <progress
                  aria-label="Monthly credits used"
                  max={data.creditsIncluded}
                  value={data.creditsUsed}
                />
                <small>
                  Resets{" "}
                  {new Date(data.until).toLocaleDateString(undefined, {
                    month: "long",
                    day: "numeric",
                    timeZone: "UTC",
                  })}{" "}
                  at 00:00 UTC. No automatic overages.
                </small>
              </div>
            ) : (
              data.started > 0 && (
                <p>
                  {data.creditsUsed} credits of usage
                  {data.plan === "complimentary" && " · No monthly limit"}
                </p>
              )
            )}
            <div className="billing-total">
              <strong>{money(data.total)}</strong>
              <small>
                {data.pending ? "Charges pending" : "Recorded spend"}
              </small>
            </div>
            <p>
              {data.started} tasks started · {data.succeeded} succeeded ·{" "}
              {data.failed} failed · {data.cancelled} cancelled
            </p>
            <dl>
              <div>
                <dt>Model · {data.modelCalls} calls</dt>
                <dd>{money(data.model)}</dd>
              </div>
              <div>
                <dt>Browser · {data.sessions} sessions</dt>
                <dd>{money(data.browser)}</dd>
              </div>
              <div>
                <dt>Proxy · {data.proxyMb.toFixed(2)} MB</dt>
                <dd>{money(data.proxy)}</dd>
              </div>
            </dl>
            <p>
              Each started task uses one credit per $0.01 of estimated provider
              costs, rounded up once. Site failures and cancellations count
              toward usage. Waiting and infrastructure failures cost no credits.
              Pending totals may change.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}

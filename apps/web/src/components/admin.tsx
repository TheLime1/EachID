import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { productionApi, workspaceRequest } from "@eachid/sdk";

type Spend = {
  model: number;
  browser: number;
  proxy: number;
  pending: number;
  tasks: number;
};
type Summary = Spend & { users: number; paying: number | null; linked: number };
type Users = {
  total: number;
  size: number;
  items: (Spend & {
    user: string;
    email: string | null;
    owner: boolean;
    plan: string;
  })[];
};
const usd = (value: number) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 5,
  });
const total = (row: Spend) => row.browser + row.proxy + row.model;
export function Admin({ money }: { money: boolean }) {
  const { getToken, userId } = useAuth();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [page, setPage] = useState(1);
  const report = useQuery({
    queryKey: ["admin-report", userId, money, month, page],
    gcTime: 0,
    retry: false,
    queryFn: () => {
      const query = new URLSearchParams({
        view: money ? "money" : "users",
        page: String(page),
      });
      if (month) query.set("month", month);
      return workspaceRequest<Summary | Users>(
        import.meta.env.VITE_EACHID_API_URL || productionApi,
        getToken,
        "/v1/admin/report",
        "GET",
        undefined,
        query,
      );
    },
  });
  const data = report.isError ? undefined : report.data;
  return (
    <main className="ws-panel history" data-ph-no-capture>
      <header className="ws-page-heading">
        <h1>Admin</h1>
        <div className="ws-heading-actions">
          {(["Users", "Money"] as const).map((tab) => (
            <Link
              to="/workspace"
              key={tab}
              search={{ view: "Admin", tab }}
              className={money === (tab === "Money") ? "primary" : "secondary"}
            >
              {tab}
            </Link>
          ))}
        </div>
      </header>
      <section className="ws-card">
        <div className="ws-card-heading">
          <h2>{money ? "Cloud spending" : "Personal accounts"}</h2>
          <div className="ws-heading-actions">
            <input
              style={{
                colorScheme: "dark",
                background: "var(--bg)",
                color: "var(--ink)",
                padding: 8,
                border: "1px solid var(--line)",
                borderRadius: 6,
              }}
              type="month"
              aria-label="Reporting month"
              value={month}
              min="2020-01"
              max={new Date().toISOString().slice(0, 7)}
              onChange={(e) => {
                setPage(1);
                setMonth(e.target.value);
              }}
            />
            <button
              className="secondary"
              onClick={() => {
                setPage(1);
                setMonth("");
              }}
            >
              All time
            </button>
          </div>
        </div>
        <p>
          {month || "All time"} · UTC · Includes complimentary and waived tasks.
          Browser and proxy amounts come from provider sessions. Model costs use
          metered tokens. Subscription status is current.
        </p>
        {report.isPending ? (
          <p role="status">Loading report…</p>
        ) : !data ? (
          <p role="alert">Couldn’t load this report.</p>
        ) : "users" in data ? (
          <>
            {Object.entries({
              "Total recorded cost": usd(total(data)),
              Browser: usd(data.browser),
              Proxy: usd(data.proxy),
              Model: usd(data.model),
              "Started tasks": data.tasks,
              "Pending reconciliation": data.pending,
              "Personal accounts": data.users,
              "Connected subscriptions": data.linked,
              "Paying subscribers": data.paying ?? "Unavailable",
            }).map(([label, value]) => (
              <div className="history-line" key={label}>
                <strong>{label}</strong>
                <span>{value}</span>
              </div>
            ))}
          </>
        ) : (
          <>
            {data.items.map((row) => (
              <article key={row.user} className="history-line">
                <div>
                  <strong style={{ textTransform: "none" }}>
                    {row.email || row.user}
                    {row.owner ? " · Owner" : ""}
                  </strong>
                  <p>
                    {row.plan} · {row.tasks} tasks · {row.pending} pending
                  </p>
                  <p>
                    Browser {usd(row.browser)} · Proxy {usd(row.proxy)} · Model{" "}
                    {usd(row.model)}
                  </p>
                </div>
                <strong>{usd(total(row))}</strong>
              </article>
            ))}
            <div className="ws-heading-actions">
              <button
                className="secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <span>
                {page} / {Math.max(1, Math.ceil(data.total / data.size))}
              </span>
              <button
                className="secondary"
                disabled={page * data.size >= data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

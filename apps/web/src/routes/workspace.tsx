import { useHydrated } from "@tanstack/react-router";
import { Badge } from "../components/ui/badge";
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { create } from "zustand";
import {
  Activity,
  ArrowUpRight,
  Bot,
  Boxes,
  ChevronRight,
  CircleUser,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Plug,
  Search,
  Settings,
  X,
} from "lucide-react";
import { identities, messages, accounts } from "@eashid/contracts";
import { Brand } from "../components/brand";

const sections = {
  Overview: LayoutDashboard,
  Domains: Globe2,
  Inboxes: Inbox,
  Accounts: Boxes,
  Vault: KeyRound,
  Agents: Bot,
  Integrations: Plug,
  Settings,
};
type Section = keyof typeof sections;
export const Route = createFileRoute("/workspace")({
  validateSearch: (s): { view: Section } => ({
    view:
      typeof s.view === "string" && Object.hasOwn(sections, s.view)
        ? (s.view as Section)
        : "Overview",
  }),
  component: Workspace,
});
const useFilter = create<{ text: string; setText: (text: string) => void }>(
  (set) => ({ text: "", setText: (text) => set({ text }) }),
);
type RecordRow = [string, string, string, string];
const rows: Record<Section, RecordRow[]> = {
  Overview: messages.map((m) => [m.subject, m.inbox, m.time, m.body]),
  Inboxes: identities.map((i) => [
    i.email,
    i.agent,
    "Active",
    messages.find((m) => m.inbox === i.email)!.body,
  ]),
  Domains: ["atlas.example", "lab.example"].map((d) => [
    d,
    "Inbound routing",
    "Connected",
    identities
      .filter((i) => i.domain === d)
      .map((i) => i.email)
      .join(" · "),
  ]),
  Accounts: accounts.map((a) => [
    a.name,
    a.identity.agent,
    a.status,
    a.identity.email,
  ]),
  Vault: accounts.map((a) => [
    a.name,
    a.identity.email,
    "Placeholder",
    "Credential storage and retrieval require the encrypted vault service.",
  ]),
  Agents: identities.map((i) => [i.agent, i.name, "Assigned", i.email]),
  Integrations: [
    ["REST API", "Local Hono service", "Demo", "GET /v1/identities"],
    [
      "MCP server",
      "Local stdio transport",
      "Demo",
      "bun packages/mcp/index.ts",
    ],
    [
      "CLI",
      "Fixture discovery",
      "Demo",
      "bun packages/cli/index.ts identities --json",
    ],
    [
      "SDKs",
      "TypeScript and Python",
      "Demo",
      "See the developer guide for usage.",
    ],
  ],
  Settings: [
    [
      "Workspace",
      "Atlas Studio",
      "Demo",
      "Sample workspace for exploring EashID.",
    ],
    [
      "Account management",
      "Clerk",
      "Pending",
      "Workspace membership and sign-in require a connected Clerk application.",
    ],
    [
      "Subscription",
      "Whop",
      "Pending",
      "Billing will be available after the payment provider is connected.",
    ],
    [
      "Retention",
      "Inbound email",
      "Pending",
      "Live retention rules require persistent storage.",
    ],
  ],
};
function Workspace() {
  const [client] = useState(() => new QueryClient());
  const search = Route.useSearch();
  const view = useHydrated() ? search.view : "Overview";
  return (
    <QueryClientProvider client={client}>
      <section className="shell">
        <aside>
          <Brand />
          <small className="eyebrow">ATLAS WORKSPACE</small>
          <nav>
            {(Object.keys(sections) as Section[]).map((name) => {
              const Icon = sections[name];
              return (
                <Link
                  key={name}
                  to="/workspace"
                  search={{ view: name }}
                  className={name === view ? "selected" : ""}
                  onClick={() => useFilter.getState().setText("")}
                >
                  <Icon size={16} />
                  {name}
                </Link>
              );
            })}
          </nav>
          <a className="docs-link" href="/docs">
            Developer docs <ArrowUpRight size={16} />
          </a>
        </aside>
        <div className="work">
          <div className="work-bar">
            <span>
              Atlas Studio <ChevronRight size={14} /> {view}
            </span>
            <CircleUser size={20} />
          </div>
          <Panel key={view} view={view} />
        </div>
      </section>
    </QueryClientProvider>
  );
}
function Panel({ view }: { view: Section }) {
  const { text, setText } = useFilter();
  const [detail, setDetail] = useState<RecordRow | null>(null);
  const { data = [] } = useQuery({
    queryKey: ["demo", view],
    queryFn: () => rows[view],
    initialData: rows[view],
  });
  const filtered = data.filter((r) =>
    r.slice(0, 3).join(" ").toLowerCase().includes(text.toLowerCase()),
  );
  return (
    <main className="panel">
      <div className="eyebrow">
        <span className="pulse" /> DEMO WORKSPACE
      </div>
      <h1>{view}</h1>
      {view === "Overview" && (
        <div className="metrics">
          {(["Domains", "Inboxes", "Accounts", "Agents"] as const).map(
            (name) => (
              <Link key={name} to="/workspace" search={{ view: name }}>
                <small>{name}</small>
                <strong>{rows[name].length}</strong>
              </Link>
            ),
          )}
        </div>
      )}
      <div className="data-heading">
        <h2>
          {view === "Overview"
            ? "Recent activity"
            : view === "Inboxes"
              ? "Virtual inboxes"
              : view + " directory"}
        </h2>
        <label className="search">
          <Search size={15} />
          <input
            aria-label={"Search " + view}
            placeholder="Filter records…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <div className="data-list">
        {filtered.map((r) => (
          <button key={r[0]} onClick={() => setDetail(r)}>
            <span>
              <strong>{r[0]}</strong>
              <small>{r[1]}</small>
            </span>
            <Badge variant="outline" className="status">
              {r[2]}
            </Badge>
            <ChevronRight size={16} />
          </button>
        ))}
        {!filtered.length && <p>No matching records.</p>}
      </div>
      {detail && (
        <section className="detail" aria-label="Record details">
          <button aria-label="Close details" onClick={() => setDetail(null)}>
            <X size={16} />
          </button>
          <div className="eyebrow">
            <Activity size={14} /> RECORD DETAILS
          </div>
          <h3>{detail[0]}</h3>
          <p>{detail[3]}</p>
        </section>
      )}
    </main>
  );
}

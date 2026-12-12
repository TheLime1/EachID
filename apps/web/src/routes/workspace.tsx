import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { ClerkProvider, SignIn, UserButton, useAuth } from "@clerk/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CircleAlert,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  Plus,
  Bot,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import { AgentSetup } from "../components/agent-setup";
import { Brand } from "../components/brand";

import { DomainConnection } from "../components/domain-connection";
import type { Domain } from "../components/domain-connection";
import { WorkspaceEditor } from "../components/workspace-editor";
import { WorkspaceGate as Gate } from "../components/workspace-gate";
import { WorkspaceOverview } from "../components/workspace-overview";
import type { Identity, Message } from "../components/workspace-overview";
import { WorkspaceInbox, InboxShortcuts } from "../components/workspace-inbox";
import { AgentTag, ColorMenu } from "../components/agent-tag";
import workspaceCss from "../workspace.css?url";

const sections = {
  Messages: Inbox,
  Agents: Bot,
  Overview: LayoutDashboard,
  Domains: Globe2,
  Vault: KeyRound,
};
type Section = keyof typeof sections;
type WorkspaceSearch = {
  view: Section;
  inbox?: string;
  order?: string;
  buy?: string;
  domain?: string;
};
function isSection(value: unknown): value is Section {
  return typeof value === "string" && Object.hasOwn(sections, value);
}
const sectionNames = Object.keys(sections).filter(isSection);
export const Route = createFileRoute("/workspace")({
  head: () => ({
    meta: [
      { title: "Workspace · EachID" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "theme-color", content: "#070809" },
    ],
    links: [{ rel: "stylesheet", href: workspaceCss }],
  }),
  validateSearch: (s): WorkspaceSearch => {
    const search: WorkspaceSearch = {
      view: isSection(s.view) ? s.view : "Messages",
    };
    if (
      s.view === "Agents" &&
      typeof s.domain === "string" &&
      s.domain.length <= 253 &&
      /^[a-z0-9.-]+$/i.test(s.domain)
    ) {
      search.domain = s.domain;
    }
    if (
      s.view === "Domains" &&
      typeof s.order === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s.order)
    ) {
      search.order = s.order;
    }
    if (s.view === "Domains" && typeof s.buy === "string" && /^[a-z0-9.-]{1,67}$/i.test(s.buy)) {
      search.buy = s.buy;
    }
    if (s.view === "Messages" && typeof s.inbox === "string" && s.inbox) {
      search.inbox = s.inbox;
    }
    return search;
  },
  component: Workspace,
});
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
type Entry = { id: string; label: string; createdAt: string };
const sectionDescriptions = {
  Overview:
    "Agent identities, connected domains, and incoming mail across your workspace.",
  Agents: "Create an identity for each agent and manage its inbox.",
  Domains: "Connect your domain or buy one through EachID for automatic setup.",
  Vault: "Store and retrieve encrypted secrets in your personal workspace.",
};
const collectionTitles = {
  Agents: "Agent directory",
  Domains: "Your domains",
  Vault: "Stored secrets",
};
function Workspace() {
  const hydrated = useHydrated();
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  if (!hydrated) return <Gate />;
  if (!key) {
    return (
      <Gate>
        <p role="alert">
          Sign-in is temporarily unavailable. Please try again later.
        </p>
      </Gate>
    );
  }
  return (
    <ClerkProvider
      publishableKey={key}
      afterSignOutUrl="/workspace"
      appearance={{
        variables: {
          colorBackground: "#101113",
          colorForeground: "#fafbf8",
          colorNeutral: "#ffffff",
          colorMuted: "#1a1c1e",
          colorMutedForeground: "#a5a8ae",
          colorInput: "#181a1d",
          colorInputForeground: "#fafbf8",
          colorBorder: "#313336",
          colorPrimary: "#c0ff18",
          colorPrimaryForeground: "#070809",
          colorRing: "#c0ff18",
          colorDanger: "#ff8989",
          fontFamily: '"Geist Variable", sans-serif',
          borderRadius: "0.65rem",
        },
      }}
    >
      <Session />
    </ClerkProvider>
  );
}
function Session() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const search = Route.useSearch();
  const returnTo = "/workspace?" + new URLSearchParams(search).toString();
  if (!isLoaded) return <Gate />;
  if (!isSignedIn) {
    return (
      <Gate>
        <SignIn
          routing="hash"
          withSignUp
          appearance={{
            elements: {
              logoBox: { display: "none" },
              cardBox: { boxShadow: "none", background: "transparent" },
              card: { padding: "0 0 1.5rem", background: "transparent", boxShadow: "none" },
              headerTitle: { fontFamily: "var(--display)", fontSize: "1.65rem", letterSpacing: "-0.045em" },
              footer: { background: "transparent", padding: 0 },
              socialButtonsBlockButton: { minHeight: "46px", backgroundColor: "#151619", border: "1px solid #303236" },
              footerActionLink: { color: "#c0ff18" },
            },
          }}
          fallbackRedirectUrl={returnTo}
          signUpFallbackRedirectUrl={returnTo}
        />
      </Gate>
    );
  }
  return <DeveloperWorkspace key={userId} />;
}
function DeveloperWorkspace() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 10_000 } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <WorkspaceLayout />
    </QueryClientProvider>
  );
}
function WorkspaceLayout() {
  const { getToken } = useAuth();
  const { view, inbox, domain, buy } = Route.useSearch();
  const navigate = Route.useNavigate();
  const inboxes = useQuery({
    queryKey: ["inboxes"],
    queryFn: () =>
      workspaceRequest<Identity[]>(api, getToken, "/v1/identities"),
    select: sortByName,
  });
  return (
    <div className="ws-shell">
      <aside className="ws-sidebar">
        <Brand />
        <small className="ws-kicker">Workspace</small>
        <nav aria-label="Workspace sections">
          {sectionNames.map((name) => {
            const Icon = sections[name];
            return (
              <Link
                key={name}
                to="/workspace"
                search={{ view: name }}
                className={name === view ? "selected" : ""}
                aria-current={name === view ? "page" : undefined}
              >
                <Icon size={16} />
                {name === "Messages" ? "Inbox" : name}
              </Link>
            );
          })}
        </nav>
        <InboxShortcuts agents={inboxes.data} active={inbox} />
        <a
          className="ws-docs"
          href="/docs"
          aria-label="Developer docs"
          title="Developer docs"
        >
          <BookOpen size={17} /> <span>Developer docs</span>{" "}
          <ArrowUpRight size={14} />
        </a>
      </aside>
      <div className="ws-content">
        <header className="ws-bar">
          <span className="ws-breadcrumb">
            Workspace <ChevronRight size={13} />{" "}
            <b>{view === "Messages" ? "Inbox" : view}</b>
          </span>
          <AgentSetup />
          <UserButton />
        </header>
        {view === "Messages" ? (
          <WorkspaceInbox
            api={api}
            getToken={getToken}
            inboxes={inboxes}
            inbox={inbox}
            onInbox={(id) =>
              void navigate({ search: { view: "Messages", inbox: id } })
            }
          />
        ) : (
          <Panel key={[view, domain, buy].join(":")} view={view} inboxes={inboxes} />
        )}
      </div>
    </div>
  );
}
function sortByName(agents: Identity[]) {
  return [...agents].sort((a, b) => a.name.localeCompare(b.name));
}
function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The request could not be completed.";
}
function VaultEntry({ entry }: { entry: Entry }) {
  const { getToken } = useAuth();
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function reveal() {
    setLoading(true);
    setError("");
    try {
      const record = await workspaceRequest<{ value: string }>(
        api,
        getToken,
        "/v1/vault/" + entry.id,
      );
      setValue(record.value);
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setLoading(false);
    }
  }
  return (
    <article>
      <div className="ws-record-heading">
        <KeyRound size={17} />
        <h3>{entry.label}</h3>
      </div>
      <p>Stored {new Date(entry.createdAt).toLocaleDateString()}</p>
      {value === null ? (
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => {
            void reveal();
          }}
        >
          {loading ? "Retrieving secret…" : "Reveal secret"}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="secondary"
            onClick={() => setValue(null)}
          >
            Hide secret
          </button>
          <pre>{value}</pre>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
function Panel({
  view,
  inboxes,
}: {
  view: Exclude<Section, "Messages">;
  inboxes: UseQueryResult<Identity[]>;
}) {
  const client = useQueryClient();
  const { order, domain, buy } = Route.useSearch();
  const { getToken } = useAuth();
  const call = <T,>(path: string, method = "GET", body?: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const domains = useQuery({
    queryKey: ["domains"],
    queryFn: () => call<Array<Domain>>("/v1/domains"),
    enabled: view === "Domains" || view === "Overview" || view === "Agents",
  });
  const messages = useQuery({
    queryKey: ["messages"],
    queryFn: () => call<Message[]>("/v1/messages"),
    enabled: view === "Overview",
  });
  const vault = useQuery({
    queryKey: ["vault"],
    queryFn: () => call<Array<Entry>>("/v1/vault"),
    enabled: view === "Vault",
  });
  const queries = {
    Domains: domains,
    Agents: inboxes,
    Vault: vault,
  };
  const current =
    view === "Overview" ? [domains, inboxes, messages] : view === "Agents" ? [domains, inboxes] : [queries[view]];
  const pending = current.some((q) => q.isLoading),
    error = current.find((q) => q.error)?.error;
  const values = view === "Overview" ? undefined : queries[view].data;
  const Icon = sections[view];
  return (
    <main className="ws-panel">
      <header className="ws-page-heading">
        <div>
          <h1>{view}</h1>
          <p>{sectionDescriptions[view]}</p>
        </div>
        {view === "Overview" && (
          <Link className="primary" to="/workspace" search={{ view: "Agents" }}>
            <Plus size={16} /> Create an agent
          </Link>
        )}
      </header>
      {pending && (
        <p className="ws-feedback" role="status">
          <LoaderCircle size={16} />
          Loading workspace records…
        </p>
      )}
      {error && (
        <div className="ws-feedback" role="alert">
          <CircleAlert size={17} />
          <span>{errorText(error)}</span>
          <button
            type="button"
            className="ws-link"
            disabled={current.some((query) => query.isFetching)}
            onClick={() => {
              for (const query of current) {
                if (query.isError) {
                  void query.refetch();
                }
              }
            }}
          >
            Try again
          </button>
        </div>
      )}
      {view === "Overview" && domains.data && inboxes.data && messages.data && (
        <WorkspaceOverview
          domains={domains.data}
          agents={inboxes.data}
          messages={messages.data}
        />
      )}
      {view !== "Overview" && (
        <div className="ws-sections">
          <WorkspaceEditor
            view={view}
            api={api}
            getToken={getToken}
            domain={domain}
            buy={buy}
            verifiedDomains={domains.data?.filter((d) => d.verifiedAt).map((d) => d.name)}
            order={order}
            onSaved={async () => {
              await queries[view].refetch();
              if (view === "Agents")
                await client.invalidateQueries({ queryKey: ["mail"] });
            }}
          />
          <section className="ws-card ws-collection">
            <div className="ws-card-heading">
              <h2>{collectionTitles[view]}</h2>
              {values && (
                <span
                  className="ws-count"
                  aria-label={values.length + " records"}
                >
                  {values.length}
                </span>
              )}
            </div>
            {values && values.length === 0 && (
              <div className="ws-empty">
                <Icon size={24} />
                <p>
                  No {view === "Vault" ? "vault entries" : view.toLowerCase()}{" "}
                  yet.
                </p>
              </div>
            )}
            <div className="records">
              {view === "Domains" &&
                domains.data?.map((d) => (
                  <DomainConnection
                    key={d.id}
                    domain={d}
                    api={api}
                    getToken={getToken}
                  />
                ))}
              {view === "Agents" &&
                inboxes.data?.map((i) => (
                  <article key={i.id}>
                    <DirectoryTag agent={i} />
                    <p className="ws-address">{i.email}</p>
                    {i.agent !== i.name && <p>Agent label · {i.agent}</p>}
                    {i.forwardingAddress && !domains.data?.some((d) => d.automaticForwarding && i.email.endsWith("@" + d.name)) && (
                      <p>
                        Forwarding destination for <strong>{i.email}</strong>
                        {" · "}
                        <code>{i.forwardingAddress}</code>.
                      </p>
                    )}
                    <Link
                      className="ws-link"
                      to="/workspace"
                      search={{ view: "Messages", inbox: i.id }}
                    >
                      Open inbox <ArrowRight size={15} />
                    </Link>
                  </article>
                ))}
              {view === "Vault" &&
                vault.data?.map((v) => <VaultEntry key={v.id} entry={v} />)}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function DirectoryTag({ agent }: { agent: Identity }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <>
      <div className="ws-record-heading">
        <AgentTag agent={agent} />
        {saving ? (
          <LoaderCircle size={16} aria-label="Saving color" />
        ) : (
          <ColorMenu
            agent={agent}
            onSelect={async (color) => {
              if (color === agent.color) return;
              setSaving(true);
              setError("");
              try {
                await workspaceRequest(
                  api,
                  getToken,
                  "/v1/identities/" + agent.id,
                  "PATCH",
                  { color },
                );
                await client.invalidateQueries({ queryKey: ["inboxes"] });
              } catch (e) {
                setError(errorText(e));
              } finally {
                setSaving(false);
              }
            }}
          />
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

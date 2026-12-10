import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { ClerkProvider, SignIn, UserButton, useAuth } from "@clerk/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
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
  Mail,
  Plus,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import { Brand } from "../components/brand";

import { DomainConnection } from "../components/domain-connection";
import type { Domain } from "../components/domain-connection";
import { WorkspaceEditor } from "../components/workspace-editor";
import { WorkspaceGate as Gate } from "../components/workspace-gate";
import { WorkspaceOverview } from "../components/workspace-overview";
import type { Identity, Message } from "../components/workspace-overview";
import workspaceCss from "../workspace.css?url";

const sections = {
  Overview: LayoutDashboard,
  Agents: Inbox,
  Messages: Mail,
  Domains: Globe2,
  Vault: KeyRound,
};
type Section = keyof typeof sections;
type WorkspaceSearch = {
  view: Section;
  inbox?: string;
  order?: string;
  domain?: string;
};
function isSection(value: unknown): value is Section {
  return typeof value === "string" && Object.hasOwn(sections, value);
}
const sectionNames = Object.keys(sections).filter(isSection);
export const Route = createFileRoute("/workspace")({
  head: () => ({
    links: [{ rel: "stylesheet", href: workspaceCss }],
  }),
  validateSearch: (s): WorkspaceSearch => {
    const search: WorkspaceSearch = {
      view: isSection(s.view) ? s.view : "Agents",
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
  Messages: "Read the latest incoming mail for your agents.",
  Domains: "Connect a domain you own, or register a new one for your agents.",
  Vault: "Store and retrieve encrypted secrets in your personal workspace.",
};
const collectionTitles = {
  Agents: "Agent directory",
  Domains: "Your domains",
  Messages: "Incoming mail",
  Vault: "Stored secrets",
};
function Workspace() {
  const hydrated = useHydrated();
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  const [open, setOpen] = useState(false);
  if (
    !hydrated ||
    (!open && !sessionStorage.getItem("eachid.workspace.open"))
  ) {
    return (
      <Gate>
        <p>
          Sign in with Clerk to manage your agents, read their mail, and connect
          your domains.
        </p>
        <button
          type="button"
          className="primary"
          onClick={() => {
            sessionStorage.setItem("eachid.workspace.open", "1");
            setOpen(true);
          }}
        >
          Continue to workspace <ArrowRight size={17} />
        </button>
      </Gate>
    );
  }
  if (!key) {
    return (
      <Gate>
        <p role="alert">
          The Clerk publishable key is missing from this build.
        </p>
      </Gate>
    );
  }
  return (
    <ClerkProvider publishableKey={key} afterSignOutUrl="/workspace">
      <Session />
    </ClerkProvider>
  );
}
function Session() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const search = Route.useSearch();
  const returnTo = "/workspace?" + new URLSearchParams(search).toString();
  if (!isLoaded) {
    return (
      <Gate>
        <p role="status">Connecting to Clerk…</p>
      </Gate>
    );
  }
  if (!isSignedIn) {
    return (
      <Gate>
        <SignIn
          routing="hash"
          fallbackRedirectUrl={returnTo}
          signUpFallbackRedirectUrl={returnTo}
        />
      </Gate>
    );
  }
  return <DeveloperWorkspace key={userId} />;
}
function DeveloperWorkspace() {
  const { getToken } = useAuth();
  const [tokenNotice, setTokenNotice] = useState("");
  async function copySession() {
    try {
      const token = await getToken({ skipCache: true });
      if (!token) {
        throw new Error();
      }
      await navigator.clipboard.writeText(token);
      setTokenNotice("Short-lived session token copied for your CLI.");
    } catch {
      setTokenNotice(
        "Could not copy the token. Check your session and clipboard permission.",
      );
    }
  }
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 10_000 } },
      }),
  );
  const { view, inbox, domain } = Route.useSearch();
  return (
    <QueryClientProvider client={client}>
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
                  {name}
                </Link>
              );
            })}
          </nav>
          <a className="ws-docs" href="/docs">
            <BookOpen size={17} /> Developer docs <ArrowUpRight size={14} />
          </a>
        </aside>
        <div className="ws-content">
          <header className="ws-bar">
            <span className="ws-breadcrumb">
              Workspace <ChevronRight size={13} /> <b>{view}</b>
            </span>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                void copySession();
              }}
            >
              <Terminal size={15} /> Copy CLI session token
            </button>
            <UserButton />
          </header>
          {tokenNotice && (
            <p className="ws-token-notice" role="status">
              {tokenNotice}
            </p>
          )}
          <Panel key={[view, inbox, domain].join(":")} view={view} />
        </div>
      </div>
    </QueryClientProvider>
  );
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
function Panel({ view }: { view: Section }) {
  const { inbox, order, domain } = Route.useSearch();
  const { getToken } = useAuth();
  const call = <T,>(path: string, method = "GET", body?: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const domains = useQuery({
    queryKey: ["domains"],
    queryFn: () => call<Array<Domain>>("/v1/domains"),
    enabled: view === "Domains" || view === "Overview",
  });
  const inboxes = useQuery({
    queryKey: ["inboxes"],
    queryFn: () => call<Array<Identity>>("/v1/identities"),
    enabled: view === "Agents" || view === "Overview",
  });
  const messages = useQuery({
    queryKey: ["messages", inbox],
    queryFn: () =>
      workspaceRequest<Array<Message>>(
        api,
        getToken,
        "/v1/messages",
        "GET",
        undefined,
        inbox ? new URLSearchParams({ inbox }) : undefined,
      ),
    enabled: view === "Messages" || view === "Overview",
  });
  const vault = useQuery({
    queryKey: ["vault"],
    queryFn: () => call<Array<Entry>>("/v1/vault"),
    enabled: view === "Vault",
  });
  const [messageId, setMessageId] = useState<string | null>(null);
  const message = useQuery({
    queryKey: ["message", messageId],
    queryFn: () =>
      call<Message & { text: string; truncated: boolean }>(
        "/v1/messages/" + messageId,
      ),
    enabled: !!messageId,
  });
  const queries = {
    Domains: domains,
    Agents: inboxes,
    Messages: messages,
    Vault: vault,
  };
  const current =
    view === "Overview" ? [domains, inboxes, messages] : [queries[view]];
  const pending = current.some((q) => q.isLoading),
    error = current.find((q) => q.error)?.error;
  const values = view === "Overview" ? undefined : queries[view].data;
  const Icon = sections[view];
  return (
    <main className="ws-panel">
      <header className="ws-page-heading">
        <div>
          <h1>{view}</h1>
          <p>
            {inbox
              ? "Incoming mail for this agent inbox."
              : sectionDescriptions[view]}
          </p>
        </div>
        {view === "Overview" && (
          <Link className="primary" to="/workspace" search={{ view: "Agents" }}>
            <Plus size={16} /> Create an agent
          </Link>
        )}
        {view === "Messages" && (
          <div className="ws-heading-actions">
            {inbox && (
              <Link
                className="ws-link"
                to="/workspace"
                search={{ view: "Messages" }}
              >
                All workspace messages
              </Link>
            )}
            <button
              type="button"
              className="secondary"
              disabled={messages.isFetching}
              onClick={() => {
                void messages.refetch();
              }}
            >
              <RefreshCw size={15} /> Refresh messages
            </button>
          </div>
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
          {view !== "Messages" && (
            <WorkspaceEditor
              view={view}
              api={api}
              getToken={getToken}
              domain={domain}
              order={order}
              onSaved={async () => {
                await queries[view].refetch();
              }}
            />
          )}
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
                    <div className="ws-record-heading">
                      <Inbox size={17} />
                      <h3>{i.name}</h3>
                    </div>
                    <p className="ws-address">{i.email}</p>
                    {i.agent !== i.name && <p>Agent label · {i.agent}</p>}
                    {i.forwardingAddress && (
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
              {view === "Messages" &&
                messages.data?.map((m) => (
                  <article key={m.id}>
                    <button
                      type="button"
                      className="ws-message-link"
                      aria-expanded={m.id === messageId}
                      onClick={() => setMessageId(m.id)}
                    >
                      <Mail size={16} />
                      {m.subject || "(No subject)"}
                    </button>
                    <p>
                      {m.sender} → {m.recipient} ·{" "}
                      {new Date(m.receivedAt).toLocaleString()}
                    </p>
                    {m.id === messageId && (
                      <section
                        className="ws-message-detail"
                        aria-label="Message detail"
                      >
                        <button
                          type="button"
                          className="ws-link"
                          onClick={() => setMessageId(null)}
                        >
                          Close message
                        </button>
                        {message.isLoading && (
                          <p role="status">Loading message…</p>
                        )}
                        {message.error && (
                          <p role="alert">{errorText(message.error)}</p>
                        )}
                        {message.data && (
                          <>
                            <pre>{message.data.text}</pre>
                            {message.data.truncated && (
                              <p>Message text was truncated.</p>
                            )}
                          </>
                        )}
                      </section>
                    )}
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

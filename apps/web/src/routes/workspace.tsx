import { BrowserPanel } from "../components/browser-panel";
import browserCss from "../browser.css?url";
import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { ClerkProvider, SignIn, UserButton, useAuth, useUser } from "@clerk/react";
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
  Monitor,
  LoaderCircle,
  Plus,
  Bot,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import { sharedDomain } from "@eachid/contracts";
import { AgentSetup } from "../components/agent-setup";
import { Brand } from "../components/brand";

import { DomainConnection, IncludedDomain } from "../components/domain-connection";
import type { Domain } from "../components/domain-connection";
import { VaultList, type AccountEntry } from "../components/vault";
import { WorkspaceEditor } from "../components/workspace-editor";
import { WorkspaceGate as Gate } from "../components/workspace-gate";
import { WorkspaceOverview } from "../components/workspace-overview";
import type { Identity, Message } from "../components/workspace-overview";
import { WorkspaceInbox, InboxShortcuts } from "../components/workspace-inbox";
import { AgentTag, ColorMenu } from "../components/agent-tag";
import workspaceCss from "../workspace.css?url";

const sections = {
  Overview: LayoutDashboard,
  Messages: Inbox,
  Agents: Bot,
  Domains: Globe2,
  Vault: KeyRound,
  Browser: Monitor,
};
type Section = keyof typeof sections;
type WorkspaceSearch = {
  view: Section;
  inbox?: string;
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
    links: [{ rel: "stylesheet", href: workspaceCss }, { rel: "stylesheet", href: browserCss }],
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
    if (s.view === "Messages" && typeof s.inbox === "string" && s.inbox) {
      search.inbox = s.inbox;
    }
    return search;
  },
  component: Workspace,
});
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;

const sectionDescriptions = {
  Overview: "See your agents, domains and latest mail at a glance.",
  Agents: "Create inboxes with your GitHub username or a verified domain.",
  Domains: "Use your GitHub prefix on eachid.email or connect your own domains.",
  Vault: "Save one login per service for each mailbox.",
};
const collectionTitles = {
  Agents: "Agent directory",
  Domains: "Your domains",
  Vault: "Saved accounts",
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
  const { view, inbox, domain } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { user } = useUser();
  const prefix = useQuery({
    queryKey: ["inbox-prefix", user?.externalAccounts.map(account => account.id)],
    enabled: !!user,
    queryFn: () => workspaceRequest<{ prefix: string | null }>(api, getToken, "/v1/inbox-prefix"),
    staleTime: Infinity,
  });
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
        {view === "Browser" ? (
          <BrowserPanel inboxes={inboxes.data ?? []} />
        ) : view === "Messages" ? (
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
          <Panel key={[view, domain].join(":")} view={view} inboxes={inboxes} prefix={prefix} />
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
function Panel({
  view,
  inboxes,
  prefix,
}: {
  view: Exclude<Section, "Messages" | "Browser">;
  inboxes: UseQueryResult<Identity[]>;
  prefix: UseQueryResult<{ prefix: string | null }>;
}) {
  const client = useQueryClient();
  const { domain } = Route.useSearch();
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
    queryFn: () => call<AccountEntry[]>("/v1/vault"),
    enabled: view === "Vault",
  });
  const queries = {
    Domains: domains,
    Agents: inboxes,
    Vault: vault,
  };
  const current = {
    Overview: [domains, inboxes, messages, prefix],
    Agents: [domains, inboxes, prefix],
    Domains: [domains, prefix],
    Vault: [inboxes, vault],
  }[view];
  const pending = current.some((q) => q.isLoading),
    error = current.find((q) => q.error)?.error;
  const values = view === "Overview" ? undefined : queries[view].data;
  const includedPrefix = prefix.data?.prefix;
  const domainCount = (domains.data?.length ?? 0) + (includedPrefix ? 1 : 0);
  const recordCount = view === "Domains" ? domainCount : values?.length;
  const Icon = sections[view];
  return (
    <main className={view === "Domains" ? "ws-panel ws-domains" : "ws-panel"}>
      <header className="ws-page-heading">
        <h1>{view}</h1>
        {view === "Overview" && (
          <Link className="primary" to="/workspace" search={{ view: "Agents" }}>
            <Plus size={16} /> New agent
          </Link>
        )}
        <p>{sectionDescriptions[view]}</p>
      </header>
      {pending && !error && (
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
          domainCount={domainCount}
          agents={inboxes.data}
          messages={messages.data}
        />
      )}
      {!pending && view !== "Overview" && (view !== "Vault" || (inboxes.data && vault.data)) && (
        <div className="ws-sections">
          <WorkspaceEditor
            key={view === "Agents" ? view + (prefix.data?.prefix ?? "") : view}
            view={view}
            prefix={prefix.data?.prefix ?? undefined}
            mailboxes={inboxes.data ?? []}
            entries={vault.data ?? []}
            api={api}
            getToken={getToken}
            domain={domain}
            verifiedDomains={domains.data?.filter((d) => d.verifiedAt && d.routingVerifiedAt).map((d) => d.name)}
            onSaved={async () => {
              await queries[view].refetch();
              if (view === "Agents")
                await client.invalidateQueries({ queryKey: ["mail"] });
            }}
          />
          <section className="ws-card ws-collection">
            <div className="ws-card-heading">
              <h2>{collectionTitles[view]}</h2>
              {recordCount !== undefined && (
                <span
                  className="ws-count"
                  aria-label={recordCount + " records"}
                >
                  {recordCount}
                </span>
              )}
            </div>
            {values && recordCount === 0 && (
              <div className="ws-empty">
                <Icon size={24} />
                <p>
                  {view === "Domains"
                    ? "Your DNS instructions will appear here when you add a domain."
                    : "No " + (view === "Vault" ? "saved accounts" : view.toLowerCase()) + " yet."}
                </p>
              </div>
            )}
            <div className="records">
              {view === "Domains" && includedPrefix && (
                <IncludedDomain
                  prefix={includedPrefix}
                  mailboxCount={inboxes.data?.filter(inbox => inbox.email.endsWith("@" + sharedDomain)).length}
                />
              )}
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
                    <Link
                      className="ws-link"
                      to="/workspace"
                      search={{ view: "Messages", inbox: i.id }}
                    >
                      Open inbox <ArrowRight size={15} />
                    </Link>
                  </article>
                ))}
              {view === "Vault" && !!vault.data?.length &&
                <VaultList api={api} getToken={getToken} entries={vault.data}
                  mailboxes={inboxes.data ?? []} refresh={vault.refetch} />}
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

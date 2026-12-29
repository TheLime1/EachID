import { FreshSessionProvider } from "../components/fresh-session";
import {useCollectionLayout} from "../components/collections";
import { CloudNav, CloudDashboard, BrowserKeyDashboard, UsageDashboard } from "../components/cloud-dashboard";
import { ActivityHistory, RenameInbox } from "../components/history";
import { Integrations } from "../components/integrations";
import { AccountInventory } from "../components/inventory";
import { Toaster, toast } from "sonner";
import { TaskReview, InboxSettings } from "../components/task-review";
import { Pager, SearchBox, usePage } from "../components/collections";
import collectionCss from "../collections.css?url";
import type { InboxIcon, InboxColor } from "@eachid/contracts";
import browserCss from "../browser.css?url";
import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import {
  ClerkProvider,
  SignIn,
  UserButton,
  useAuth,
  useUser,
} from "@clerk/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BadgeCheck,
  ChevronRight,
  CircleAlert,
  Cloud,
  History,
  X,
  SlidersHorizontal,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  List,
  Webhook,
  Users,
  Wallet,
  Mailbox,
  LoaderCircle,
  Plus,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";

import { WorkspaceAgentSetup } from "../components/agent-setup";
import { Brand } from "../components/brand";

import {
  DomainConnection,
  IncludedDomain,
} from "../components/domain-connection";
import type { Domain } from "../components/domain-connection";
import { Admin } from "../components/admin";
import { FailedTraces } from "../components/failed-traces";
import { VerifiedWebsites } from "../components/verified-websites";
import directoryCss from "../components/verified-websites.css?url";
import { WorkspaceEditor } from "../components/workspace-editor";
import { WorkspaceGate as Gate } from "../components/workspace-gate";
import { WorkspaceOverview } from "../components/workspace-overview";
import type { Identity, Message } from "../components/workspace-overview";
import { MarkRead, WorkspaceInbox, InboxShortcuts, MessageReader } from "../components/workspace-inbox";
import { ForwardingDialog, ForwardingLink } from "../components/forwarding-dialog";
import { AgentTag, IconPicker, ColorMenu } from "../components/agent-tag";
import workspaceCss from "../workspace.css?url";

const sections = {
  Overview: LayoutDashboard,
  Messages: Inbox,
  Agents: Mailbox,
  Domains: Globe2,
  Vault: KeyRound,
  Cloud,
  History,
  API: Webhook,
};
type Section = keyof typeof sections | "BrowserUse" | "Usage" | "Admin" | "Websites";
function sectionTitle(view: Section) {
  if (view === "Websites") return "Verified websites";
  if (view === "BrowserUse") return "Cloud key";
  return view === "API" ? "API & Webhooks" : view === "Messages" ? "Inbox" : view === "Agents" ? "Mailboxes" : view;
}
type WorkspaceSearch = {
  view: Section;
  tab?: "Accounts" | "Money" | "Failed traces";
  inbox?: string;
  domain?: string;
  task?: string;
  plan?: "cloud";
  create?: string;
  forwarding?: "setup";
};
function isSection(value: unknown): value is Section {
  return typeof value === "string" && (Object.hasOwn(sections, value) || ["BrowserUse","Usage","Admin","Websites"].includes(value));
}
const sectionNames = Object.keys(sections) as Array<keyof typeof sections>;
export const Route = createFileRoute("/workspace")({
  head: () => ({
    meta: [
      { title: "Workspace · EachID" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "theme-color", content: "#070809" },
    ],
    links: [
      { rel: "stylesheet", href: workspaceCss },
      { rel: "stylesheet", href: directoryCss },
      { rel: "stylesheet", href: browserCss },
      { rel: "stylesheet", href: collectionCss },
    ],
  }),
  validateSearch: (s): WorkspaceSearch => {
    const search: WorkspaceSearch = {
      view: s.view === "Inventory" ? "Vault" : s.view === "Mailboxes" ? "Agents" : isSection(s.view) ? s.view : "Messages",
    };
    if (
      search.view === "Agents" &&
      typeof s.domain === "string" &&
      s.domain.length <= 253 &&
      /^[a-z0-9.-]+$/i.test(s.domain)
    ) {
      search.domain = s.domain;
    }
    if (s.view === "Messages" && typeof s.inbox === "string" && s.inbox) {
      search.inbox = s.inbox;
    }
    if (search.view === "Agents" && s.forwarding === "setup") {
      search.forwarding = "setup";
      delete search.domain;
    } else if (search.view === "Agents" && s.create === "new") search.create = "new";
    if (s.view === "Billing" || (s.view === "Overview" && s.plan === "cloud")) search.view = "BrowserUse";
    if (s.view==="Admin") search.tab=s.tab==="Money" || s.tab==="Failed traces" ? s.tab : "Accounts";
    if (
      s.view === "Overview" &&
      typeof s.task === "string" &&
      /^[0-9a-f-]{36}$/i.test(s.task)
    )
      search.task = s.task;
    return search;
  },
  component: Workspace,
});
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;

const sectionDescriptions = {
  Overview: "See your mailboxes, domains and latest mail at a glance.",
  Agents: "You can edit a mailbox’s display name. The mailbox and its email address are permanent.",
  Domains:
    "Use your GitHub prefix on eachid.email or connect your own domains.",
  Vault: "Save multiple logins per website with Forward. Other mailboxes allow one per website.",
};
const collectionTitles = {
  Agents: "Mailbox directory",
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
              card: {
                padding: "0 0 1.5rem",
                background: "transparent",
                boxShadow: "none",
              },
              headerTitle: {
                fontFamily: "var(--display)",
                fontSize: "1.65rem",
                letterSpacing: "-0.045em",
              },
              footer: { background: "transparent", padding: 0 },
              socialButtonsBlockButton: {
                minHeight: "46px",
                backgroundColor: "#151619",
                border: "1px solid #303236",
              },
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
      <FreshSessionProvider><WorkspaceLayout /></FreshSessionProvider>
    </QueryClientProvider>
  );
}
function AdminShortcuts({active,selected}:{active:boolean;selected:WorkspaceSearch["tab"]}) {
  const [expanded,setExpanded] = useState(active);
  useEffect(()=>{if(active)setExpanded(true)},[active]);
  return (
    <section className="admin-shortcuts" aria-label="Owner reports">
      <button type="button" className="ws-kicker" aria-expanded={expanded}
        aria-controls="admin-reports" onClick={()=>setExpanded(!expanded)}>
        Admin <ChevronRight size={14}/>
      </button>
      <div id="admin-reports" hidden={!expanded}>
        {(["Accounts","Money","Failed traces"] as const).map(tab=>{
          const Icon = tab==="Money" ? Wallet : tab==="Failed traces" ? CircleAlert : Users;
          return <Link key={tab} to="/workspace" search={{view:"Admin",tab}}
            aria-current={active && selected===tab?"page":undefined}>
            <Icon size={16}/>{tab}
          </Link>
        })}
      </div>
    </section>
  );
}

function WorkspaceLayout() {
  const { getToken, userId } = useAuth();
  const client = useQueryClient();
  const spamKey = "eachid.hideSpam." + userId;
  const [hideSpam, setHideSpam] = useState(() => {
    try {
      return localStorage.getItem(spamKey) !== "false";
    } catch {
      return true;
    }
  });
  function changeSpamFilter(value: boolean) {
    setHideSpam(value);
    try {
      localStorage.setItem(spamKey, String(value));
    } catch {
      // The active session still respects the filter when storage is disabled.
    }
  }
  const [shortcutMessage, setShortcutMessage] = useState<Message>();
  const { view, inbox, domain, task, tab, forwarding } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { user } = useUser();
  const prefix = useQuery({
    queryKey: [
      "inbox-prefix",
      user?.externalAccounts.map((account) => account.id),
    ],
    enabled: !!user,
    queryFn: () =>
      workspaceRequest<{ prefix: string | null; owner?: boolean }>(
        api,
        getToken,
        "/v1/inbox-prefix",
      ),
    staleTime: Infinity,
  });
  useEffect(() => {
    // The first prefix reservation can create Forward after the directory loads.
    if (prefix.data?.prefix) void client.invalidateQueries({ queryKey: ["identities"] });
  }, [client, prefix.data?.prefix]);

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
                aria-label={sectionTitle(name)}
                to="/workspace"
                search={{ view: name }}
                className={name === view ? "selected" : ""}
                aria-current={name === view ? "page" : undefined}
              >
                <Icon size={16} />
                {name === "API" ? <span>API<span className="api-long"> &amp; Webhooks</span></span> : sectionTitle(name)}
              </Link>
            );
          })}
        </nav>
        <InboxShortcuts api={api} getToken={getToken} hideSpam={hideSpam} onOpen={setShortcutMessage} />
        {prefix.data?.owner && <AdminShortcuts active={view==="Admin"} selected={tab} />}
        <Link className="website-directory-button" to="/workspace" search={{view:"Websites"}}
          aria-current={view==="Websites" ? "page" : undefined}>
          <BadgeCheck size={17} aria-hidden /> Verified websites <ChevronRight size={14} aria-hidden />
        </Link>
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
        <Toaster
          theme="dark"
          position="bottom-right"
          closeButton
          visibleToasts={4}
          toastOptions={{ className: "ws-toast" }}
        />
        <header className="ws-bar">
          <span className="ws-breadcrumb">
            Workspace <ChevronRight size={13} />{" "}
            <b>{sectionTitle(view)}</b>
          </span>
          <CloudNav />
          <WorkspaceAgentSetup />
          <UserButton
            userProfileMode="modal"
            userProfileProps={{
              appearance: {
                elements: {
                  modalBackdrop: "account-backdrop",
                  modalContent: "account-dialog",
                  cardBox: "account-card",
                  scrollBox: "account-panel",
                  pageScrollBox: "account-settings",
                  profilePageContent: "account-page",
                  profileSection: "account-section",
                },
              },
            }}
          />
        </header>
        {task && <TaskReview key={task} id={task} />}
        {view === "BrowserUse" ? <BrowserKeyDashboard/> : view === "Usage" ? <UsageDashboard/> : view === "Admin" ? (prefix.data?.owner ? (tab==="Failed traces" ? <FailedTraces/> : <Admin money={tab==="Money"}/>) : <main className="ws-panel">{prefix.isPending ? "Loading…" : "Access unavailable."}</main>) : view === "Vault" ? (
          <AccountInventory />
        ) : view === "Websites" ? (
          <main className="ws-panel" data-ph-no-capture>
            <header className="ws-page-heading">
              <h1>Verified websites</h1>
              <p>Explore successful EachID Cloud signups or vote for the next website to test.</p>
            </header>
            <VerifiedWebsites dashboard getToken={getToken} />
          </main>
        ) : view === "Cloud" ? (
          <CloudDashboard />
        ) : view === "History" ? (
          <ActivityHistory />
        ) : view === "API" ? (
          <Integrations />
        ) : view === "Messages" ? (
          <WorkspaceInbox
            api={api}
            getToken={getToken}
            inbox={inbox}
            hideSpam={hideSpam}
            onHideSpam={changeSpamFilter}
            onInbox={(id) =>
              void navigate({ search: { view: "Messages", inbox: id } })
            }
          />
        ) : (
          <Panel key={[view, domain].join(":")} view={view} prefix={prefix} hideSpam={hideSpam} />
        )}
      </div>
      {forwarding && (
        <ForwardingDialog
          api={api}
          getToken={getToken}
          prefix={prefix}
          onClose={() => void navigate({ search: { view: "Agents" }, replace: true })}
        />
      )}
      {/* Keep the dialog outside the sticky sidebar's stacking context. */}
      {shortcutMessage && (
        <MessageReader
          api={api}
          getToken={getToken}
          message={shortcutMessage}
          agent={shortcutMessage.mailbox}
          onClose={() => setShortcutMessage(undefined)}
        />
      )}
    </div>
  );
}
function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The request could not be completed.";
}
function Panel({
  view,
  prefix,
  hideSpam,
}: {
  view: "Overview" | "Agents" | "Domains";
  prefix: UseQueryResult<{ prefix: string | null }>;
  hideSpam: boolean;
}) {
  const client = useQueryClient();
  const { layout, changeLayout } = useCollectionLayout(view);
  const { domain, create } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [modal, setModal] = useState<"create" | "settings" | null>(null);
  const showEditor = modal === "create" || !!create || !!domain;
  const closeModal = () => {
    setModal(null);
    if (create || domain)
      void navigate({ search: { view: "Agents" }, replace: true });
  };
  const { getToken } = useAuth();
  const call = <T,>(path: string, method = "GET", body?: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const domains = useQuery({
    queryKey: ["domains"],
    refetchInterval: view === "Domains" ? 30_000 : false,
    queryFn: () => call<Array<Domain>>("/v1/domains"),
    enabled: view === "Domains" || view === "Overview" || view === "Agents",
  });
  const messages = usePage<Message>({ api, getToken }, "messages", {
    enabled: view === "Overview",
    params: hideSpam ? { hideSpam: "true" } : undefined,
    size: 5,
  });
  const inboxes = usePage<Identity>({ api, getToken }, "identities", {
    // Reserve the first Forward address before requesting directory counts.
    enabled: !prefix.isPending,
    size: view === "Agents" ? 25 : 1,
  });
  const list=inboxes;
  const queries = {
    Domains: domains,
    Agents: inboxes,
  };
  const current = {
    Overview: [domains, inboxes, messages, prefix],
    Agents: [domains, inboxes, prefix],
    Domains: [domains, prefix],
  }[view];
  const pending = current.some((q) => q.isLoading),
    error = current.find((q) => q.error)?.error;
  const values = view === "Overview" ? undefined : queries[view].data;
  const includedPrefix = prefix.data?.prefix;
  const domainCount = (domains.data?.length ?? 0) + (includedPrefix ? 1 : 0);
  const recordCount = view === "Domains" ? domainCount : list.total;
  const Icon = sections[view];
  return (
    <main className={view === "Domains" ? "ws-panel ws-domains" : "ws-panel"}>
      <header className="ws-page-heading">
        <h1>{sectionTitle(view)}</h1>
        {view === "Overview" && (
          <Link
            className="primary"
            to="/workspace"
            search={{ view: "Agents", create: "new" }}
          >
            <Plus size={16} /> New mailbox
          </Link>
        )}
        {view === "Agents" && (
          <div className="ws-heading-actions">
            <ForwardingLink />
            {view === "Agents" && (
              <button
                className="secondary"
                aria-label="Mailbox numbering"
                title="Mailbox numbering"
                onClick={() => setModal("settings")}
              >
                <SlidersHorizontal size={16} />
              </button>
            )}
            <button className="primary" onClick={() => setModal("create")}>
              <Plus size={16} />
              New mailbox
            </button>
          </div>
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
          agentCount={inboxes.total}
          messageCount={messages.total}
          messages={messages.items}
        />
      )}
      {!pending &&
        view !== "Overview" && (
          <div className="ws-sections">
            <EditorFrame
              view={view}
              open={showEditor || modal === "settings"}
              settings={modal === "settings"}
              close={closeModal}
            >
              <WorkspaceEditor
                key={
                  view === "Agents" ? view + (prefix.data?.prefix ?? "") : view
                }
                view={view}
                prefix={prefix.data?.prefix ?? undefined}
                api={api}
                getToken={getToken}
                domain={domain}
                verifiedDomains={domains.data
                  ?.filter((d) => d.verifiedAt && d.routingVerifiedAt)
                  .map((d) => d.name)}
                onSaved={async () => {
                  if (view === "Domains") await domains.refetch();
                  else {
                    list.setPage(1);
                    list.setSearch("");
                      await Promise.all([
                        client.invalidateQueries({ queryKey: ["identities"] }),
                        client.invalidateQueries({ queryKey: ["domains"] }),
                      ]);
                  }
                }}
              />
            </EditorFrame>
            <section className="ws-card ws-collection">
              <div className="ws-card-heading collection-heading">
                <h2>{collectionTitles[view]}</h2>
                {recordCount !== undefined && (
                  <span
                    className="ws-count"
                    aria-label={recordCount + " records"}
                  >
                    {recordCount}
                  </span>
                )}
                {view==="Agents" && <MarkRead/>}
                <div
                  className="layout-switch"
                  role="group"
                  aria-label={view + " layout"}
                >
                  {(["list", "grid"] as const).map((mode) => {
                    const Icon = mode === "list" ? List : LayoutGrid;
                    const label = mode === "list" ? "List view" : "Grid view";
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-label={label}
                        title={label}
                        aria-pressed={layout === mode}
                        onClick={() => changeLayout(mode)}
                      >
                        <Icon size={16} aria-hidden />
                      </button>
                    );
                  })}
                </div>
              </div>
              {view !== "Domains" && (
                <div className="collection-tools">
                  <SearchBox
                    list={list}
                    label={
                      view === "Agents" ? "Search mailboxes" : "Search accounts"
                    }
                    placeholder={
                      view === "Agents"
                        ? "Search by name or email"
                        : "Search services or mailboxes"
                    }
                  />
                  <Pager list={list} />
                </div>
              )}
              {values && recordCount === 0 && (
                <div className="ws-empty">
                  <Icon size={24} />
                  <p>
                    {view === "Domains"
                      ? "Your DNS instructions will appear here when you add a domain."
                      : list.search
                        ? "No matches. Try a different search."
                        : "No " +
                          sectionTitle(view).toLowerCase() +
                          " yet."}
                  </p>
                </div>
              )}
              <div className="records" data-layout={layout}>
                {view === "Domains" && includedPrefix && (
                  <IncludedDomain
                    prefix={includedPrefix}
                    mailboxCount={inboxes.data?.shared}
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
                  inboxes.items.map((i) => (
                    <article className="agent-row" key={i.id}>
                      <DirectoryTag agent={i} />
                      <div className="agent-address">
                        <p className="ws-address">{i.email}</p>
                        {i.agent && i.agent !== i.name && <p>Additional label · {i.agent}</p>}
                      </div>
                      <div className="agent-actions">
                        <MarkRead inbox={i.id} label={i.email}/>
                        <Link className="ws-link" to="/workspace" search={{ view: "Messages", inbox: i.id }}>
                          Open inbox <ArrowRight size={15} />
                        </Link>
                      </div>
                    </article>
                  ))}
              </div>
              {view !== "Domains" && <Pager list={list} />}
            </section>
          </div>
        )}
    </main>
  );
}

function EditorFrame({
  view,
  open,
  settings,
  close,
  children,
}: {
  view: string;
  open: boolean;
  settings: boolean;
  close: () => void;
  children: React.ReactNode;
}) {
  if (view === "Domains") return children;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <Dialog.Overlay className="editor-backdrop" />
      <Dialog.Content className="editor-dialog" aria-describedby={undefined}>
        <Dialog.Title className="sr-only">
          {settings
            ? "Mailbox numbering"
            : view === "Agents"
              ? "New mailbox"
              : "New login"}
        </Dialog.Title>
        <Dialog.Close className="mail-icon" aria-label="Close editor">
          <X size={18} />
        </Dialog.Close>
        {settings ? <InboxSettings /> : children}
      </Dialog.Content>
    </Dialog.Root>
  );
}

function DirectoryTag({ agent }: { agent: Identity }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(change: { icon?: InboxIcon; color?: InboxColor; name?: string; agent?: string }) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await workspaceRequest(
        api,
        getToken,
        "/v1/identities/" + agent.id,
        "PATCH",
        change,
      );
      toast.success("Mailbox updated");
      await Promise.all(
        ["identities", "messages", "vault", "inventory"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="ws-record-heading">
        <AgentTag agent={agent} />
        {saving ? (
          <LoaderCircle size={16} aria-label="Saving mailbox" />
        ) : (
          <div className="agent-tools">
            {agent.isForwarding ? (
              <ForwardingLink compact />
            ) : (
              <>
              <RenameInbox agent={agent} save={name => save({name, agent:name})} />
              <IconPicker
                icon={agent.icon ?? "bot"}
                label={"Change icon for " + agent.name}
                onSelect={(icon) => void save({ icon })}
              />
              </>
            )}
            <ColorMenu
              agent={agent}
              onSelect={(color) => void save({ color })}
            />
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

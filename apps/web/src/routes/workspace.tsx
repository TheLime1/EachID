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
  ChevronRight,
  CircleAlert,
  X,
  SlidersHorizontal,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  List,
  LoaderCircle,
  Plus,
  Bot,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";

import { AgentSetup } from "../components/agent-setup";
import { Brand } from "../components/brand";

import {
  DomainConnection,
  IncludedDomain,
} from "../components/domain-connection";
import type { Domain } from "../components/domain-connection";
import { VaultList, type AccountEntry } from "../components/vault";
import { VaultExport } from "../components/vault-export";
import { WorkspaceEditor } from "../components/workspace-editor";
import { WorkspaceGate as Gate } from "../components/workspace-gate";
import { WorkspaceOverview } from "../components/workspace-overview";
import type { Identity, Message } from "../components/workspace-overview";
import { WorkspaceInbox, InboxShortcuts, MessageReader } from "../components/workspace-inbox";
import { ForwardingDialog, ForwardingLink } from "../components/forwarding-dialog";
import { AgentTag, IconPicker, ColorMenu } from "../components/agent-tag";
import workspaceCss from "../workspace.css?url";

const sections = {
  Overview: LayoutDashboard,
  Messages: Inbox,
  Agents: Bot,
  Domains: Globe2,
  Vault: KeyRound,
};
type Section = keyof typeof sections;
type WorkspaceSearch = {
  view: Section;
  inbox?: string;
  domain?: string;
  task?: string;
  plan?: "cloud";
  create?: string;
  forwarding?: "setup";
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
    links: [
      { rel: "stylesheet", href: workspaceCss },
      { rel: "stylesheet", href: browserCss },
      { rel: "stylesheet", href: collectionCss },
    ],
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
    if (s.view === "Agents" && s.forwarding === "setup") {
      search.forwarding = "setup";
      delete search.domain;
    } else if (s.view === "Agents" && s.create === "new") search.create = "new";
    if (s.view === "Overview" && s.plan === "cloud") search.plan = "cloud";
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
  Overview: "See your agents, domains and latest mail at a glance.",
  Agents: "Create inboxes with your GitHub username or a verified domain.",
  Domains:
    "Use your GitHub prefix on eachid.email or connect your own domains.",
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
      <WorkspaceLayout />
    </QueryClientProvider>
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
  const { view, inbox, domain, task, plan, forwarding } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { user } = useUser();
  const prefix = useQuery({
    queryKey: [
      "inbox-prefix",
      user?.externalAccounts.map((account) => account.id),
    ],
    enabled: !!user,
    queryFn: () =>
      workspaceRequest<{ prefix: string | null }>(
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
        <InboxShortcuts api={api} getToken={getToken} hideSpam={hideSpam} onOpen={setShortcutMessage} />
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
            <b>{view === "Messages" ? "Inbox" : view}</b>
          </span>
          <AgentSetup />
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
        {plan === "cloud" && <CloudPlan />}
        {task && <TaskReview key={task} id={task} />}
        {view === "Messages" ? (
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
function CloudPlan() {
  const { getToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<{
    active: boolean;
    checkout?: string;
    linked?: boolean;
  }>();
  async function check() {
    setBusy(true);
    setError("");
    try {
      const status = await workspaceRequest<NonNullable<typeof plan>>(
        api,
        getToken,
        "/v1/browser/subscription",
        "POST",
        {},
      );
      setPlan(status);
      if (status.active) toast.success("Cloud is active");
    } catch (e) {
      setPlan(undefined);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ws-card cloud-plan" aria-label="Cloud subscription">
      <h2>EachID Cloud · $9 / month</h2>
      {plan?.active ? (
        <p role="status">
          Cloud is active. Ask your agent for a Cloud task and review its
          request here before it runs.
        </p>
      ) : (
        <>
          <p>
            Check for a subscription using your verified EachID email on Whop.
            Use the same email at checkout, then return here to activate Cloud.
          </p>
          {plan?.checkout && (
            <p role="status">
              No active subscription found. If you just paid, check again before
              subscribing.
            </p>
          )}
          {plan?.linked && (
            <p role="status">
              Your linked subscription is inactive. Renew it in Whop to
              continue.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div>
            {plan?.checkout && !busy && (
              <a
                className="primary"
                href={plan.checkout}
                target="_blank"
                rel="noopener noreferrer"
              >
                Subscribe on Whop <ArrowUpRight size={15} />
              </a>
            )}
            <button
              className={plan ? "secondary" : "primary"}
              onClick={check}
              disabled={busy}
            >
              {busy ? "Checking…" : plan ? "Check again" : "Check subscription"}
            </button>
          </div>
        </>
      )}
      {plan?.linked && (
        <a
          className="ws-link"
          href="https://whop.com/orders/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Manage on Whop <ArrowUpRight size={15} />
        </a>
      )}
    </section>
  );
}
function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The request could not be completed.";
}
type Layout = "list" | "grid";

function useCollectionLayout(view: Section) {
  // Panel is keyed by section. Only the layout preference is stored locally.
  const key = "eachid.layout." + view;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return localStorage.getItem(key) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  function changeLayout(next: Layout) {
    setLayout(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private browsing can disable storage. Switching still works.
    }
  }
  return { layout, changeLayout };
}

function Panel({
  view,
  prefix,
  hideSpam,
}: {
  view: Exclude<Section, "Messages">;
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
  const vault = usePage<AccountEntry>({ api, getToken }, "vault", {
    enabled: view === "Vault",
  });
  const list = view === "Vault" ? vault : inboxes;
  function refreshVault() {
    return client.invalidateQueries({
      predicate: ({ queryKey: [resource, params] }) =>
        resource === "vault" ||
        (resource === "identities" &&
          typeof params === "object" &&
          params !== null &&
          "forService" in params),
    });
  }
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
  const recordCount = view === "Domains" ? domainCount : list.total;
  const Icon = sections[view];
  return (
    <main className={view === "Domains" ? "ws-panel ws-domains" : "ws-panel"}>
      <header className="ws-page-heading">
        <h1>{view}</h1>
        {view === "Overview" && (
          <Link
            className="primary"
            to="/workspace"
            search={{ view: "Agents", create: "new" }}
          >
            <Plus size={16} /> New agent
          </Link>
        )}
        {(view === "Agents" || view === "Vault") && (
          <div className="ws-heading-actions">
            {view === "Agents" && <ForwardingLink />}
            {view === "Vault" && (
              <VaultExport
                api={api}
                disabled={!vault.data || (!vault.total && !vault.search.trim())}
              />
            )}
            {view === "Agents" && (
              <button
                className="secondary"
                aria-label="Inbox defaults"
                title="Inbox defaults"
                onClick={() => setModal("settings")}
              >
                <SlidersHorizontal size={16} />
              </button>
            )}
            <button className="primary" onClick={() => setModal("create")}>
              <Plus size={16} />
              {view === "Agents" ? "New agent" : "New login"}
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
        view !== "Overview" &&
        (view !== "Vault" || (inboxes.data && vault.data)) && (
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
                mailboxes={inboxes.items}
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
                    if (view === "Vault") await refreshVault();
                    else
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
                      view === "Agents" ? "Search agents" : "Search accounts"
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
                          (view === "Vault"
                            ? "saved accounts"
                            : view.toLowerCase()) +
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
                      <p className="ws-address">{i.email}</p>
                      {i.agent && i.agent !== i.name && (
                        <p>Agent label · {i.agent}</p>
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
                {view === "Vault" && !!vault.items.length && (
                  <VaultList
                    api={api}
                    getToken={getToken}
                    entries={vault.items}
                    refresh={refreshVault}
                  />
                )}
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
            ? "Inbox defaults"
            : view === "Agents"
              ? "New agent"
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
  async function save(change: { icon?: InboxIcon; color?: InboxColor }) {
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
      toast.success("Agent updated");
      await Promise.all(
        ["identities", "messages", "vault"].map((key) =>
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
          <LoaderCircle size={16} aria-label="Saving agent" />
        ) : (
          <div className="agent-tools">
            {agent.isForwarding ? (
              <ForwardingLink compact />
            ) : (
              <IconPicker
                icon={agent.icon ?? "bot"}
                label={"Change icon for " + agent.name}
                onSelect={(icon) => void save({ icon })}
              />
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

import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import {
  ClerkProvider,
  CreateOrganization,
  OrganizationSwitcher,
  SignIn,
  UserButton,
  useAuth,
} from "@clerk/react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowUpRight,
  Globe2,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Mail,
} from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import { Brand } from "../components/brand";

const sections = {
  Overview: LayoutDashboard,
  Domains: Globe2,
  Inboxes: Inbox,
  Messages: Mail,
  Vault: KeyRound,
};
type Section = keyof typeof sections;
export const Route = createFileRoute("/workspace")({
  validateSearch: (s): { view: Section; inbox?: string } => ({
    ...(s.view === "Messages" && typeof s.inbox === "string" && s.inbox
      ? { inbox: s.inbox }
      : {}),
    view:
      typeof s.view === "string" && Object.hasOwn(sections, s.view)
        ? (s.view as Section)
        : "Overview",
  }),
  component: Workspace,
});
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
type Domain = {
  id: string;
  name: string;
  verifiedAt: string | null;
  verification: { name: string; value: string };
};
type Identity = { id: string; name: string; email: string; agent: string };
type Message = {
  id: string;
  sender: string;
  recipient: string;
  subject: string;
  receivedAt: string;
};
type Entry = { id: string; label: string; createdAt: string };
function Gate({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="top">
        <Brand />
        <a href="/docs">Developer docs</a>
      </header>
      <main className="panel gate">
        <div className="eyebrow">EACHID WORKSPACE</div>
        <h1>Workspace access</h1>
        {children}
      </main>
    </>
  );
}
function Workspace() {
  const hydrated = useHydrated();
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  const [open, setOpen] = useState(false);
  if (!hydrated || !open)
    return (
      <Gate>
        <p>
          Sign in with Clerk to manage your organization’s inboxes, domains and
          vault.
        </p>
        <button className="primary" onClick={() => setOpen(true)}>
          Continue to workspace
        </button>
      </Gate>
    );
  if (!key)
    return (
      <Gate>
        <p role="alert">
          The Clerk publishable key is missing from this build.
        </p>
      </Gate>
    );
  return (
    <ClerkProvider publishableKey={key} afterSignOutUrl="/workspace">
      <Session />
    </ClerkProvider>
  );
}
function Session() {
  const { isLoaded, isSignedIn, userId, orgId } = useAuth();
  const search = Route.useSearch();
  const returnTo = "/workspace?" + new URLSearchParams(search).toString();
  if (!isLoaded)
    return (
      <Gate>
        <p role="status">Connecting to Clerk…</p>
      </Gate>
    );
  if (!isSignedIn)
    return (
      <Gate>
        <SignIn
          routing="hash"
          fallbackRedirectUrl={returnTo}
          signUpFallbackRedirectUrl={returnTo}
        />
      </Gate>
    );
  if (!orgId)
    return (
      <Gate>
        <p>Choose or create an organization.</p>
        <OrganizationSwitcher hidePersonal />
        <CreateOrganization
          routing="hash"
          afterCreateOrganizationUrl={returnTo}
        />
      </Gate>
    );
  return <OrganizationWorkspace key={userId + ":" + orgId} />;
}
function OrganizationWorkspace() {
  const { getToken } = useAuth();
  const [tokenNotice, setTokenNotice] = useState("");
  async function copySession() {
    try {
      const token = await getToken({ skipCache: true });
      if (!token) throw new Error();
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
        defaultOptions: { queries: { retry: false, staleTime: 10000 } },
      }),
  );
  const { view, inbox } = Route.useSearch();
  return (
    <QueryClientProvider client={client}>
      <section className="shell">
        <aside>
          <Brand />
          <small className="eyebrow">WORKSPACE</small>
          <nav>
            {(Object.keys(sections) as Section[]).map((name) => {
              const Icon = sections[name];
              return (
                <Link
                  key={name}
                  to="/workspace"
                  search={{ view: name }}
                  className={name === view ? "selected" : ""}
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
            <OrganizationSwitcher hidePersonal />
            <button className="secondary" onClick={copySession}>
              Copy CLI session token
            </button>
            {tokenNotice && <small role="status">{tokenNotice}</small>}
            <UserButton />
          </div>
          <Panel key={view + ":" + (inbox ?? "")} view={view} />
        </div>
      </section>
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
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <article>
      <h3>{entry.label}</h3>
      <small>Stored {new Date(entry.createdAt).toLocaleDateString()}</small>
      {value === null ? (
        <button className="secondary" disabled={loading} onClick={reveal}>
          Reveal secret
        </button>
      ) : (
        <>
          <button className="secondary" onClick={() => setValue(null)}>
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
  const { inbox } = Route.useSearch();
  const { getToken, orgRole } = useAuth();
  const admin = orgRole === "org:admin";
  const call = <T,>(path: string, method = "GET", body?: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const domains = useQuery({
    queryKey: ["domains"],
    queryFn: () => call<Domain[]>("/v1/domains"),
    enabled: view === "Domains" || view === "Overview",
  });
  const inboxes = useQuery({
    queryKey: ["inboxes"],
    queryFn: () => call<Identity[]>("/v1/identities"),
    enabled: view === "Inboxes" || view === "Overview",
  });
  const messages = useQuery({
    queryKey: ["messages", inbox],
    queryFn: () =>
      workspaceRequest<Message[]>(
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
    queryFn: () => call<Entry[]>("/v1/vault"),
    enabled: view === "Vault" && admin,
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
    Inboxes: inboxes,
    Messages: messages,
    Vault: vault,
  };
  const refresh = async () => {
    if (view in queries) await queries[view as keyof typeof queries].refetch();
  };
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      call(path, "POST", body),
    onSuccess: refresh,
    gcTime: 0,
  });
  const [operationError, setOperationError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setNotice("");
    setOperationError("");
    // Keep secret values out of the React Query mutation cache.
    setSaving(true);
    try {
      const path = {
        Domains: "/v1/domains",
        Inboxes: "/v1/identities",
        Vault: "/v1/vault",
      }[view as "Domains" | "Inboxes" | "Vault"];
      await call(path, "POST", values);
      form.reset();
      setNotice("Saved.");
      await refresh();
    } catch (e) {
      setOperationError(errorText(e));
    } finally {
      setSaving(false);
    }
  }
  const current =
    view === "Overview"
      ? [domains, inboxes, messages]
      : view === "Vault" && !admin
        ? []
        : [queries[view]];
  const pending = current.some((q) => q.isLoading),
    error = current.find((q) => q.error)?.error;
  const values =
    view === "Domains"
      ? domains.data
      : view === "Inboxes"
        ? inboxes.data
        : view === "Messages"
          ? messages.data
          : view === "Vault"
            ? vault.data
            : undefined;
  return (
    <main className="panel">
      <h1>{view}</h1>
      {view === "Messages" && (
        <div>
          {inbox && (
            <Link to="/workspace" search={{ view: "Messages" }}>
              All workspace messages
            </Link>
          )}
          <button
            className="secondary"
            disabled={messages.isFetching}
            onClick={() => messages.refetch()}
          >
            Refresh messages
          </button>
        </div>
      )}
      {pending && <p role="status">Loading workspace records…</p>}
      {error && <p role="alert">{errorText(error)}</p>}
      {view === "Overview" && !error && !pending && (
        <div className="metrics">
          {(
            [
              ["Domains", domains.data?.length],
              ["Inboxes", inboxes.data?.length],
              ["Messages", messages.data?.length],
            ] as const
          ).map(([name, count]) => (
            <Link key={name} to="/workspace" search={{ view: name }}>
              <small>{name}</small>
              <strong>{count}</strong>
            </Link>
          ))}
        </div>
      )}
      {view === "Domains" && (
        <p>
          Add a domain you control, publish its TXT record, then verify
          ownership.
        </p>
      )}
      {view === "Inboxes" && (
        <p>
          Create inboxes on verified domains. Configure inbound email routing
          for delivery.
        </p>
      )}
      {admin &&
        (["Domains", "Inboxes", "Vault"] as Section[]).includes(view) && (
          <form className="workspace-form" onSubmit={submit}>
            {view === "Domains" && (
              <label>
                Domain
                <input name="name" required placeholder="mail.example.com" />
              </label>
            )}
            {view === "Inboxes" && (
              <>
                <label>
                  Name
                  <input name="name" required maxLength={100} />
                </label>
                <label>
                  Inbox address
                  <input type="email" name="email" required />
                </label>
                <label>
                  Agent
                  <input name="agent" required maxLength={100} />
                </label>
              </>
            )}
            {view === "Vault" && (
              <>
                <label>
                  Label
                  <input name="label" required />
                </label>
                <label>
                  Secret
                  <input
                    name="value"
                    type="password"
                    required
                    autoComplete="new-password"
                  />
                </label>
              </>
            )}
            <button className="primary" disabled={saving}>
              {view === "Domains"
                ? "Add domain"
                : view === "Inboxes"
                  ? "Create inbox"
                  : "Store secret"}
            </button>
          </form>
        )}
      {operationError && <p role="alert">{operationError}</p>}
      {notice && <p role="status">{notice}</p>}
      {view === "Vault" && !admin && (
        <p>An organization administrator can manage vault entries.</p>
      )}
      {values && values.length === 0 && (
        <p>No {view === "Vault" ? "vault entries" : view.toLowerCase()} yet.</p>
      )}
      <div className="records">
        {view === "Domains" &&
          domains.data?.map((d) => (
            <article key={d.id}>
              <h3>{d.name}</h3>
              {d.verifiedAt ? (
                <small>Verified</small>
              ) : (
                <>
                  <p>Pending verification</p>
                  <dl>
                    <dt>TXT name</dt>
                    <dd>
                      <code>{d.verification.name}</code>
                    </dd>
                    <dt>TXT value</dt>
                    <dd>
                      <code>{d.verification.value}</code>
                    </dd>
                  </dl>
                  {admin && (
                    <button
                      className="secondary"
                      disabled={mutation.isPending}
                      onClick={() =>
                        mutation.mutate({
                          path: "/v1/domains/" + d.id + "/verify",
                        })
                      }
                    >
                      Verify DNS
                    </button>
                  )}
                </>
              )}
            </article>
          ))}
        {mutation.error && <p role="alert">{errorText(mutation.error)}</p>}
        {view === "Inboxes" &&
          inboxes.data?.map((i) => (
            <article key={i.id}>
              <h3>{i.name}</h3>
              <p>
                {i.email} · {i.agent}
              </p>
              <Link to="/workspace" search={{ view: "Messages", inbox: i.id }}>
                Open inbox
              </Link>
            </article>
          ))}
        {view === "Messages" &&
          messages.data?.map((m) => (
            <article key={m.id}>
              <button className="secondary" onClick={() => setMessageId(m.id)}>
                {m.subject || "(No subject)"}
              </button>
              <p>
                {m.sender} → {m.recipient} ·{" "}
                {new Date(m.receivedAt).toLocaleString()}
              </p>
            </article>
          ))}
        {view === "Messages" && messageId && (
          <article aria-label="Message detail">
            <button onClick={() => setMessageId(null)}>Close message</button>
            {message.isLoading && <p>Loading message…</p>}
            {message.error && <p role="alert">{errorText(message.error)}</p>}
            {message.data && (
              <>
                <h3>{message.data.subject}</h3>
                <pre>{message.data.text}</pre>
                {message.data.truncated && <p>Message text was truncated.</p>}
              </>
            )}
          </article>
        )}
        {view === "Vault" &&
          admin &&
          vault.data?.map((v) => <VaultEntry key={v.id} entry={v} />)}
      </div>
    </main>
  );
}

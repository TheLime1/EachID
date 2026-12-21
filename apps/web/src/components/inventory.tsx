import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { KeyRound, LayoutGrid, List, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { accountService } from "@eachid/contracts";
import {
  productionApi,
  workspaceRequest,
  type InventoryEntry,
} from "@eachid/sdk";
import {
  AgentPicker,
  Pager,
  SearchBox,
  useCollectionLayout,
  usePage,
} from "./collections";
import { VaultList, methods, statuses, type AccountEntry } from "./vault";
import { VaultExport } from "./vault-export";
import type { Identity } from "./workspace-overview";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));

type Selection = { entry?: InventoryEntry; addPassword?: boolean; removePending?: boolean };

function Editor({
  entry,
  addPassword,
  removePending,
  close,
  refresh,
}: Selection & {
  close: () => void;
  refresh: () => Promise<unknown>;
}) {
  const { getToken } = useAuth();
  const [mailbox, setMailbox] = useState<Identity>();
  const [service, setService] = useState(entry?.service ?? "");
  const [method, setMethod] = useState<string>(
    addPassword ? "password" : (entry?.method ?? "password"),
  );
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(!!removePending);
  const [saving, setSaving] = useState(false);
  const normalized = accountService(service);
  const forwarding = entry?.isForwarding ?? mailbox?.isForwarding;
  const identityId = entry?.identityId ?? mailbox?.id;
  const [original, setOriginal] = useState(entry?.loginEmail ?? "");
  const [manual, setManual] = useState(false);
  const sources =
    useQuery({
      queryKey: ["forwarding", "vault", identityId],
      enabled: !!forwarding,
      queryFn: () =>
        workspaceRequest<{ sources: { email: string }[] }>(
          api,
          getToken,
          "/v1/forwarding",
        ),
    }).data?.sources ?? [];
  const usePicker =
    sources.length > 0 &&
    !manual &&
    (!original || sources.some((s) => s.email === original));
  async function submit(form: HTMLFormElement) {
    if (saving || !normalized || !identityId) return;
    const data = new FormData(form);
    const status = data.get("status");
    const username = String(data.get("username") ?? "").trim();
    // Read passwords only at submission. Never put them in the query cache.
    const password = data.get("password");
    const routing = forwarding
      ? {
          loginEmail: String(data.get("loginEmail") ?? "").trim() || undefined,
          accountLabel:
            String(data.get("accountLabel") ?? "").trim() || undefined,
        }
      : {};
    setSaving(true);
    setError("");
    try {
      if (removing && entry) {
        await workspaceRequest(
          api,
          getToken,
          "/v1/inventory/" + entry.id,
          "DELETE",
          undefined,
          entry.status === "pending" ? new URLSearchParams({ status: "pending" }) : undefined,
        );
        toast.success("Account removed from Vault");
      } else if (password && !entry?.hasPassword) {
        await workspaceRequest(api, getToken, "/v1/vault", "POST", {
          identityId,
          service: normalized.label,
          ...routing,
          username:
            username ||
            (forwarding
              ? routing.loginEmail
              : (entry?.email ?? mailbox?.email)),
          accountId: entry?.id,
          password: String(password),
          status: String(status),
        });
        toast.success("Login saved to Vault");
      } else if (entry) {
        await workspaceRequest(
          api,
          getToken,
          "/v1/inventory/" + entry.id,
          "PATCH",
          {
            status,
            method,
            ...routing,
            username: entry.hasPassword ? undefined : username || null,
          },
        );
        toast.success("Account updated");
      } else {
        await workspaceRequest(api, getToken, "/v1/inventory", "POST", {
          identityId,
          service: normalized.label,
          status,
          method,
          ...routing,
          username: username || undefined,
        });
        toast.success("Account added to Vault");
      }
      close();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save this account.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <Dialog.Portal
        container={
          typeof document === "undefined"
            ? null
            : document.querySelector(".ws-content")
        }
      >
        <Dialog.Overlay className="editor-backdrop" />
        <Dialog.Content className="editor-dialog account-editor">
          <div className="ws-card" data-ph-no-capture>
            <Dialog.Title>
              {removePending
                ? "Delete pending account?"
                : removing
                  ? "Remove account from Vault?"
                  : addPassword
                    ? "Add password"
                    : entry
                      ? "Edit account"
                      : "Add account"}
            </Dialog.Title>
            <Dialog.Description>
              {removePending
                ? "This removes the pending record from Vault. Your mailbox, messages and any account on the website will stay."
                : removing
                  ? "Your mailbox and the account on the website will stay unchanged."
                  : addPassword
                    ? "Save your current login. The sign-in method will change to Password."
                    : "Changes apply only to Vault. Your website account stays unchanged."}
            </Dialog.Description>
            <form
              className="workspace-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(e.currentTarget);
              }}
            >
              {entry ? (
                <div className="account-summary">
                  <strong>{entry.service}</strong>
                  <bdi>{entry.loginEmail ?? entry.email}</bdi>
                  {entry.accountLabel && <span>{entry.accountLabel}</span>}
                </div>
              ) : (
                <>
                  <label>
                    Service or website
                    <input
                      name="service"
                      placeholder="example.com"
                      maxLength={2048}
                      autoComplete="off"
                      required
                      value={service}
                      onChange={(e) => setService(e.target.value)}
                    />
                    {service.trim() && !normalized && (
                      <small role="alert">
                        Enter a service name or website without credentials.
                      </small>
                    )}
                  </label>
                  <div className="vault-mailbox">
                    Mailbox
                    <AgentPicker
                      api={api}
                      getToken={getToken}
                      current={mailbox}
                      onChange={setMailbox}
                      empty="Choose mailbox"
                      label="Account mailbox"
                      service={normalized?.key}
                    />
                    {mailbox ? (
                      <small>
                        <bdi>{mailbox.email}</bdi>
                      </small>
                    ) : (
                      <Link
                        className="ws-link"
                        to="/workspace"
                        search={{ view: "Agents", create: "new" }}
                      >
                        Create a mailbox
                      </Link>
                    )}
                  </div>
                </>
              )}
              {!removing && (
                <>
                  <div className="vault-details">
                    {!addPassword && (
                      <label>
                        Sign-in method
                        <select
                          name="method"
                          value={method}
                          onChange={(e) => setMethod(e.target.value)}
                        >
                          {options(methods)}
                        </select>
                      </label>
                    )}
                    <label>
                      Account status
                      <select
                        name="status"
                        defaultValue={entry?.status ?? "active"}
                      >
                        {options(statuses)}
                      </select>
                    </label>
                  </div>
                  {forwarding && (
                    <>
                      <label>
                        Original email
                        {usePicker ? (
                          <select
                            name="loginEmail"
                            required
                            value={original}
                            onChange={(e) => {
                              const value = e.target.value;
                              setManual(value === "other");
                              setOriginal(value === "other" ? "" : value);
                            }}
                          >
                            <option value="">Choose an original address</option>
                            {sources.map((s) => (
                              <option key={s.email} value={s.email}>
                                {s.email}
                              </option>
                            ))}
                            <option value="other">Use another address</option>
                          </select>
                        ) : (
                          <input
                            name="loginEmail"
                            type="email"
                            autoComplete="off"
                            maxLength={254}
                            placeholder="you@outlook.com"
                            required
                            value={original}
                            onChange={(e) => setOriginal(e.target.value)}
                          />
                        )}
                        <small>
                          Use this address on the website. Forward receives the
                          messages.
                        </small>
                      </label>
                      {!usePicker && sources.length > 0 && (
                        <button
                          type="button"
                          className="ws-link"
                          onClick={() => {
                            setManual(false);
                            setOriginal("");
                          }}
                        >
                          Choose a saved address
                        </button>
                      )}
                      <label>
                        Account label
                        <input
                          name="accountLabel"
                          maxLength={80}
                          autoComplete="off"
                          required
                          pattern=".*\S.*"
                          placeholder="Personal or work"
                          defaultValue={entry?.accountLabel ?? ""}
                        />
                        <small>
                          Choose a distinct nickname for each login. Agents can
                          see it.
                        </small>
                      </label>
                    </>
                  )}
                  {!entry?.hasPassword ? (
                    <>
                      <label>
                        {forwarding
                          ? "Website username (optional)"
                          : "Username or email (optional)"}
                        <input
                          name="username"
                          defaultValue={entry?.username ?? ""}
                          autoComplete="off"
                          pattern=".*\S.*"
                          maxLength={254}
                          placeholder={
                            forwarding
                              ? "Defaults to original email"
                              : (mailbox?.email ?? "Defaults to mailbox email")
                          }
                        />
                        {forwarding && (
                          <small>
                            Enter a separate username if the website uses one.
                          </small>
                        )}
                      </label>
                      {method === "password" && (
                        <label>
                          Password
                          <input
                            type="password"
                            name="password"
                            required={addPassword}
                            autoComplete="new-password"
                            maxLength={8192}
                            placeholder={
                              addPassword
                                ? "Current password"
                                : "Optional • add later"
                            }
                          />
                        </label>
                      )}
                      {!addPassword && (
                        <small>
                          Without a saved password, your username is visible in
                          the account list.
                        </small>
                      )}
                    </>
                  ) : (
                    <small>
                      Your saved login stays encrypted. Use Manage password to
                      update it.
                    </small>
                  )}
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="account-actions">
                {entry && !entry.hasPassword && !addPassword && (
                  <button
                    type="button"
                    className={removing ? "secondary" : "account-remove"}
                    disabled={saving}
                    onClick={() => {
                      if (removePending) return close();
                      setError("");
                      setRemoving(!removing);
                    }}
                  >
                    {!removing && <Trash2 size={15} aria-hidden />}
                    {removePending ? "Cancel" : removing ? "Go back" : "Remove from Vault"}
                  </button>
                )}
                <button
                  type="submit"
                  className={removing ? "secondary account-confirm" : "primary"}
                  disabled={saving || !identityId || !normalized}
                >
                  {saving ? (removing ? "Removing…" : "Saving…")
                    : removePending ? "Delete pending account"
                    : removing ? "Confirm removal"
                    : addPassword ? "Save password"
                    : entry ? "Save changes" : "Add account"}
                </button>
              </div>
            </form>
            <Dialog.Close
              className="mail-icon"
              disabled={saving}
              aria-label="Close account editor"
            >
              <X size={16} />
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AccountInventory() {
  const { userId, sessionId } = useAuth();
  // Clear revealed credentials and in-progress edits when the session changes.
  return <Inventory key={userId + "/" + sessionId} />;
}

function Inventory() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const { layout, changeLayout } = useCollectionLayout("Vault");
  const [editor, setEditor] = useState<Selection>();
  const [status, setStatus] = useState("");
  const [method, setMethod] = useState("");
  const [mailbox, setMailbox] = useState<Identity>();
  const params: Record<string, string> = {};
  if (status) params.status = status;
  if (method) params.method = method;
  if (mailbox) params.inbox = mailbox.id;
  const list = usePage<InventoryEntry>({ api, getToken }, "inventory", {
    params,
    poll: 30000,
  });
  const filtered = !!(status || method || mailbox);
  const secrets = usePage<AccountEntry>({ api, getToken }, "vault", {
    params: { standalone: "1" },
    enabled: !filtered,
  });
  function refresh() {
    return client.invalidateQueries({
      predicate: ({ queryKey: [resource, params] }) =>
        resource === "vault" ||
        resource === "inventory" ||
        resource === "history" ||
        (resource === "identities" &&
          typeof params === "object" &&
          params !== null &&
          "forService" in params),
    });
  }
  return (
    <main className="ws-panel inventory" data-ph-no-capture>
      <header className="ws-page-heading">
        <h1>Vault</h1>
        <div className="ws-heading-actions">
          <VaultExport
            api={api}
            disabled={
              !filtered && !list.search.trim() && !list.total && !secrets.total
            }
          />
          <button className="primary" onClick={() => setEditor({})}>
            <Plus size={16} /> Add account
          </button>
        </div>
        <p>
          Use Forward for multiple accounts on one website. Other mailboxes
          allow one login per website.
        </p>
      </header>
      <section className="ws-card ws-collection">
        <div className="ws-card-heading collection-heading">
          <h2>Accounts</h2>
          <span className="ws-count">{list.total}</span>
          <div className="layout-switch" role="group" aria-label="Vault layout">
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
        <div className="inventory-filters">
          <SearchBox
            list={{
              ...list,
              setSearch(value) {
                list.setSearch(value);
                secrets.setSearch(value);
              },
            }}
            label="Search accounts"
            placeholder="Service, mailbox or address"
          />
          <AgentPicker
            api={api}
            getToken={getToken}
            current={mailbox}
            onChange={(value) => {
              list.setPage(1);
              setMailbox(value);
            }}
            empty="All mailboxes"
            label="Filter by mailbox"
          />
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              list.setPage(1);
              setStatus(e.target.value);
            }}
          >
            <option value="">All statuses</option>
            {options(statuses)}
          </select>
          <select
            aria-label="Filter by sign-in method"
            value={method}
            onChange={(e) => {
              list.setPage(1);
              setMethod(e.target.value);
            }}
          >
            <option value="">All methods</option>
            {options(methods)}
          </select>
        </div>
        {list.error ? (
          <p role="alert">{list.error.message}</p>
        ) : list.isLoading ? (
          <p role="status">Loading accounts…</p>
        ) : !list.items.length ? (
          <div className="ws-empty">
            <KeyRound size={24} />
            <p>
              {filtered || list.search
                ? "No accounts match these filters."
                : "Add your first account to Vault."}
            </p>
          </div>
        ) : (
          <div className="records" data-layout={layout}>
            <VaultList
              accounts={list.items}
              api={api}
              getToken={getToken}
              edit={(entry, action) => setEditor({
                entry, addPassword: action === "password", removePending: action === "removePending",
              })}
              refresh={refresh}
            />
          </div>
        )}
        <Pager list={list} />
      </section>
      {!filtered && (secrets.error || !!secrets.total) && (
        <section className="ws-card ws-collection vault-standalone">
          <div className="ws-card-heading">
            <h2>Standalone secrets</h2>
            <span className="ws-count">{secrets.total}</span>
          </div>
          {secrets.error ? (
            <p role="alert">{secrets.error.message}</p>
          ) : (
            <div className="records" data-layout={layout}>
              <VaultList
                secrets={secrets.items}
                api={api}
                getToken={getToken}
                refresh={refresh}
              />
            </div>
          )}
          <Pager list={secrets} />
        </section>
      )}
      {editor && (
        <Editor
          {...editor}
          close={() => setEditor(undefined)}
          refresh={refresh}
        />
      )}
    </main>
  );
}

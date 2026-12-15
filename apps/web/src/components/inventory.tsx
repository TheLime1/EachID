import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { KeyRound, Pencil, Plus, X } from "lucide-react";
import {
  productionApi,
  workspaceRequest,
  type InventoryEntry,
} from "@eachid/sdk";
import { AgentPicker, Pager, SearchBox, usePage } from "./collections";
import type { Identity } from "./workspace-overview";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const methods = {
  password: "Password",
  passwordless: "Passwordless",
  sso: "Single sign-on",
  unknown: "Unknown",
};
const statuses = {
  pending: "Pending",
  active: "Active",
  suspended: "Suspended",
  closed: "Closed",
};
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));

function Editor({
  entry,
  close,
  refresh,
}: {
  entry?: InventoryEntry;
  close: () => void;
  refresh: () => void;
}) {
  const { getToken } = useAuth();
  const [mailbox, setMailbox] = useState<Identity>();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState(false);
  async function submit(form: HTMLFormElement) {
    if (saving) return;
    const data = new FormData(form);
    const details = { status: data.get("status"), method: data.get("method") };
    setSaving(true);
    setError("");
    try {
      if (entry) {
        await workspaceRequest(
          api,
          getToken,
          "/v1/inventory/" + entry.id,
          removing ? "DELETE" : "PATCH",
          removing ? undefined : details,
        );
      } else {
        await workspaceRequest(api, getToken, "/v1/inventory", "POST", {
          ...details,
          identityId: mailbox?.id,
          service: data.get("service"),
        });
      }
      refresh();
      close();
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
        <Dialog.Content className="editor-dialog">
          <div className="ws-card" data-ph-no-capture>
            <Dialog.Title>
              {removing
                ? "Remove from Inventory?"
                : entry
                  ? "Edit account"
                  : "Add account"}
            </Dialog.Title>
            <Dialog.Description>
              {removing
                ? "This removes only the Inventory record. It leaves your mailbox and website account unchanged."
                : "Track a registration here. Store passwords separately in Vault."}
            </Dialog.Description>
            <form
              className="workspace-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(e.currentTarget);
              }}
            >
              {entry ? (
                <div>
                  <strong>{entry.service}</strong>
                  <br />
                  <bdi>{entry.email}</bdi>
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
                      pattern=".*\S.*"
                    />
                  </label>
                  <div>
                    Mailbox
                    <AgentPicker
                      api={api}
                      getToken={getToken}
                      current={mailbox}
                      onChange={setMailbox}
                      empty="Choose mailbox"
                      label="Account mailbox"
                    />
                    {mailbox && (
                      <small>
                        <bdi>{mailbox.email}</bdi>
                      </small>
                    )}
                  </div>
                </>
              )}
              <div hidden={removing}>
                <label>
                  Sign-in method
                  <select
                    name="method"
                    defaultValue={entry?.method ?? "passwordless"}
                  >
                    {options(methods)}
                  </select>
                </label>
                <label style={{ marginTop: 14 }}>
                  Account status
                  <select
                    name="status"
                    defaultValue={entry?.status ?? "active"}
                  >
                    {options(statuses)}
                  </select>
                </label>
              </div>
              {error && <p role="alert">{error}</p>}
              <button
                className="primary"
                disabled={saving || (!entry && !mailbox)}
              >
                {removing
                  ? "Confirm removal"
                  : entry
                    ? "Save changes"
                    : "Add account"}
              </button>
              {entry && !entry.hasPassword && (
                <button
                  type="button"
                  className="secondary"
                  disabled={saving}
                  onClick={() => {
                    setError("");
                    setRemoving(!removing);
                  }}
                >
                  {removing ? "Go back" : "Remove from Inventory"}
                </button>
              )}
              {entry?.hasPassword && (
                <small>
                  Linked to a Vault login. You can mark the account closed and
                  keep its password.
                </small>
              )}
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
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [editor, setEditor] = useState<InventoryEntry | "new">();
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
  return (
    <main className="ws-panel inventory" data-ph-no-capture>
      <header className="ws-page-heading">
        <h1>Inventory</h1>
        <button className="primary" onClick={() => setEditor("new")}>
          <Plus size={16} /> Add account
        </button>
        <p>
          Track website accounts by mailbox, including pending signups and
          passwordless logins. Saved Vault logins appear here automatically.
        </p>
      </header>
      <section className="ws-card">
        <div className="ws-card-heading">
          <h2>
            Accounts <small>{list.total}</small>
          </h2>
          <SearchBox
            list={list}
            label="Search inventory"
            placeholder="Service, mailbox or address"
          />
        </div>
        <div className="inventory-filters">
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
            {status || method || mailbox || list.search
              ? "No accounts match these filters."
              : "Add your first account or save a login in Vault."}
          </div>
        ) : (
          list.items.map((row) => (
            <article key={row.id} className="inventory-record">
              <div>
                <strong>{row.service}</strong>
                <Link
                  className="ws-link"
                  to="/workspace"
                  title={row.name}
                  search={{ view: "Messages", inbox: row.identityId }}
                >
                  <bdi>{row.email}</bdi>
                </Link>
              </div>
              <span className="inventory-method">
                {methods[row.method]}
                {row.hasPassword && (
                  <small>
                    <KeyRound size={12} /> Saved in Vault
                  </small>
                )}
              </span>
              <span className="inventory-status" data-status={row.status}>
                {statuses[row.status]}
              </span>
              <button
                className="mail-icon"
                title="Edit account"
                aria-label={"Edit " + row.service + " for " + row.email}
                disabled={list.isPlaceholderData}
                onClick={() => setEditor(row)}
              >
                <Pencil size={15} />
              </button>
            </article>
          ))
        )}
        <Pager list={list} />
      </section>
      {editor && (
        <Editor
          entry={editor === "new" ? undefined : editor}
          close={() => setEditor(undefined)}
          refresh={() => {
            void client.invalidateQueries({ queryKey: ["inventory"] });
            void client.invalidateQueries({ queryKey: ["history"] });
          }}
        />
      )}
    </main>
  );
}

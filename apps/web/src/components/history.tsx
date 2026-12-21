import { useState } from "react";
import { useAuth } from "@clerk/react";
import { Dialog } from "radix-ui";
import { Pencil, X } from "lucide-react";
import { productionApi } from "@eachid/sdk";
import type { Identity } from "./workspace-overview";
import { Pager, SearchBox, usePage } from "./collections";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
type EventRow = {
  id: string;
  action: string;
  success: boolean;
  email: string | null;
  clientId: string | null;
  createdAt: string;
};
export function RenameInbox({
  agent,
  save,
}: {
  agent: Identity;
  save: (name: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        className="mail-icon"
        aria-label={"Rename " + agent.name}
        title="Edit mailbox display name"
      >
        <Pencil size={15} />
      </Dialog.Trigger>
      <Dialog.Portal
        container={
          typeof document === "undefined"
            ? null
            : document.querySelector(".ws-content")
        }
      >
        <Dialog.Overlay className="editor-backdrop" />
        <Dialog.Content className="editor-dialog">
          <div className="ws-card">
            <Dialog.Title>Edit mailbox display name</Dialog.Title>
            <Dialog.Description>
              The address <bdi>{agent.email}</bdi> is permanent. Mail and
              password resets will still go there.
            </Dialog.Description>
            <form
              className="workspace-form"
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(
                  new FormData(e.currentTarget).get("name"),
                ).trim();
                if (name) {
                  setOpen(false);
                  void save(name);
                }
              }}
            >
              <label>
                Display name
                <input
                  required
                  name="name"
                  maxLength={160}
                  defaultValue={agent.name}
                  pattern=".*\S.*"
                />
              </label>
              <button className="primary">Save name</button>
            </form>
            <Dialog.Close className="mail-icon" aria-label="Cancel rename">
              <X size={16} />
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function activityLabel(action: string) {
  if (action === "create_agent") return "Create mailbox";
  if (action === "update_agent") return "Update mailbox";
  if (action === "provision_inboxes") return "Provision mailboxes";
  return action.replaceAll("_", " ");
}

export function ActivityHistory() {
  const { getToken } = useAuth();
  const list = usePage<EventRow>({ api, getToken }, "history", {
    poll: 15000,
    size: 10,
  });
  return (
    <main className="ws-panel history">
      <header className="ws-page-heading">
        <div>
          <h1>History</h1>
          <p>Review mailbox activity and connected clients.</p>
        </div>
      </header>
      <section className="ws-card">
        <div className="ws-card-heading">
          <h2>
            Workspace activity{" "}
            <span className="history-count">{list.total}</span>
          </h2>
          <SearchBox
            list={list}
            label="Search history"
            placeholder="Action, client or mailbox"
          />
        </div>
        {list.error ? (
          <p role="alert">{list.error.message}</p>
        ) : list.isLoading ? (
          <p role="status">Loading history…</p>
        ) : !list.items.length ? (
          <div className="ws-empty">
            {list.search
              ? "No matching activity."
              : "New mailbox and MCP actions will appear here."}
          </div>
        ) : (
          list.items.map((e) => (
            <article key={e.id} className="history-line">
              <div>
                <strong>{activityLabel(e.action)}</strong>
                <p>
                  {e.email ?? "Workspace"} ·{" "}
                  {e.clientId?.startsWith("vault-key:")
                    ? "Vault API key · " + e.clientId.slice(-8)
                    : e.clientId
                      ? "MCP / " + e.clientId
                      : "Dashboard or API"}
                </p>
              </div>
              <span data-success={e.success}>
                {e.success ? "Succeeded" : "Failed"}
              </span>
              <time dateTime={e.createdAt}>
                {new Date(e.createdAt).toLocaleString()}
              </time>
            </article>
          ))
        )}
        <Pager list={list} />
      </section>
    </main>
  );
}

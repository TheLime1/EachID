import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { Pencil, Webhook, X } from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import type { Identity } from "./workspace-overview";
import { AgentPicker, Pager, SearchBox, usePage } from "./collections";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
type EventRow = {
  id: string;
  action: string;
  success: boolean;
  email: string | null;
  clientId: string | null;
  createdAt: string;
};
type Hook = {
  id: string;
  host: string;
  identityId: string | null;
  last: { delivered: boolean; nextAt: string | null; attempts: number } | null;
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
        title="Rename display name"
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
            <Dialog.Title>Rename display name</Dialog.Title>
            <Dialog.Description>
              Mail and password resets will still go to <bdi>{agent.email}</bdi>
              . This address is permanent.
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

function Webhooks() {
  const { getToken } = useAuth();
  const [mailbox, setMailbox] = useState<Identity>();
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState("");
  const hooks = useQuery({
    queryKey: ["webhooks"],
    queryFn: () => workspaceRequest<Hook[]>(api, getToken, "/v1/webhooks"),
    refetchInterval: 30000,
  });
  async function mutate(form?: HTMLFormElement) {
    setBusy(true);
    setError("");
    try {
      if (form) {
        const result = await workspaceRequest<{ secret: string }>(
          api,
          getToken,
          "/v1/webhooks",
          "POST",
          { url: new FormData(form).get("url"), identityId: mailbox?.id },
        );
        setSecret(result.secret);
        form.reset();
        setMailbox(undefined);
      } else {
        await workspaceRequest(
          api,
          getToken,
          "/v1/webhooks/" + remove,
          "DELETE",
        );
        setRemove("");
      }
      await hooks.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update webhooks.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ws-card">
      <h2>Email webhooks</h2>
      <p>
        Send a signed event to your HTTPS endpoint when mail arrives. Each event
        includes the inbox and message IDs, without the subject or message body.{" "}
        <a className="ws-link" href="/docs#email-webhooks">
          Verify signatures
        </a>
      </p>
      {secret ? (
        <div className="hook-secret" data-ph-no-capture>
          <p>Store this signing secret now. It appears only once.</p>
          <code>{secret}</code>
          <button className="secondary" onClick={() => setSecret("")}>
            I saved it
          </button>
        </div>
      ) : (
        <form
          className="workspace-form"
          data-ph-no-capture
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void mutate(e.currentTarget);
          }}
        >
          <label>
            Endpoint
            <input
              type="url"
              required
              name="url"
              maxLength={2048}
              placeholder="https://example.com/eachid"
              autoComplete="off"
              pattern="https://.+"
              title="Use an HTTPS endpoint"
            />
          </label>
          <AgentPicker
            api={api}
            getToken={getToken}
            current={mailbox}
            onChange={setMailbox}
            empty="All inboxes"
            label="Webhook inbox"
          />
          <small>
            {mailbox ? (
              <bdi>{mailbox.email}</bdi>
            ) : (
              "Receives events for all current and future inboxes."
            )}
          </small>
          <button className="primary" disabled={busy}>
            Add webhook
          </button>
        </form>
      )}
      {(error || hooks.error) && (
        <p role="alert">{error || hooks.error?.message}</p>
      )}
      {hooks.data?.map((h) => (
        <div className="history-line" key={h.id}>
          <div>
            <strong>{h.host}</strong>
            <p>
              {h.identityId
                ? "Inbox " + h.identityId.slice(0, 8)
                : "All inboxes"}{" "}
              ·{" "}
              {!h.last
                ? "Waiting for mail"
                : h.last.delivered
                  ? "Delivered"
                  : !h.last.nextAt
                    ? "Delivery failed"
                    : h.last.attempts
                      ? "Retry scheduled"
                      : "Queued"}
            </p>
          </div>
          {remove === h.id ? (
            <>
              <button className="secondary" onClick={() => setRemove("")}>
                Cancel
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void mutate()}
              >
                Confirm removal
              </button>
            </>
          ) : (
            <button className="secondary" onClick={() => setRemove(h.id)}>
              Remove
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
export function ActivityHistory() {
  const { getToken } = useAuth();
  const [hooks, setHooks] = useState(false);
  const list = usePage<EventRow>({ api, getToken }, "history", { poll: 15000 });
  return (
    <main className="ws-panel history">
      <header className="ws-page-heading">
        <div>
          <h1>History</h1>
          <p>Review mailbox activity and connected clients.</p>
        </div>
        <button
          className="secondary"
          aria-expanded={hooks}
          onClick={() => setHooks(!hooks)}
        >
          <Webhook size={15} /> Webhooks
        </button>
      </header>
      {hooks && <Webhooks />}
      <section className="ws-card">
        <div className="ws-card-heading">
          <h2>Workspace activity</h2>
          <SearchBox
            list={list}
            label="Search history"
            placeholder="Action, client or inbox"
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
                <strong>{e.action.replaceAll("_", " ")}</strong>
                <p>
                  {e.email ?? "Workspace"} ·{" "}
                  {e.clientId ? "MCP / " + e.clientId : "Dashboard or API"}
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

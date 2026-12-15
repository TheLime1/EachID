import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { VaultKeys } from "./vault-keys";
import { Pencil, X } from "lucide-react";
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
  email: string | null;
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

function Webhooks() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [mailbox, setMailbox] = useState<Identity>();
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState("");
  const [testing, setTesting] = useState("");
  const [result, setResult] = useState<{ hook: string; error?: string }>();
  const hooks = useQuery({
    queryKey: ["webhooks"],
    queryFn: () => workspaceRequest<Hook[]>(api, getToken, "/v1/webhooks"),
    refetchInterval: 30000,
  });
  async function testHook(id: string) {
    if (busy || testing) return;
    setTesting(id);
    setResult(undefined);
    setError("");
    try {
      const response = await workspaceRequest<{ delivered: boolean }>(
        api,
        getToken,
        "/v1/webhooks/" + id + "/test",
        "POST",
      );
      if (!response.delivered) throw new Error("Could not confirm delivery.");
      setResult({ hook: id });
    } catch (error) {
      setResult({
        hook: id,
        error:
          error instanceof Error
            ? error.message
            : "Could not confirm delivery.",
      });
    } finally {
      setTesting("");
      void client.invalidateQueries({ queryKey: ["history"] });
    }
  }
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
      void client.invalidateQueries({ queryKey: ["history"] });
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
        includes the mailbox and message IDs, without the subject or message
        body.{" "}
        <a className="ws-link" href="/docs#email-webhooks">
          Verify signatures
        </a>
      </p>
      <p>
        Send a signed <code>webhook.test</code> event to check delivery without
        sending an email. You can test once every 15 seconds per workspace.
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
            empty="All mailboxes"
            label="Webhook mailbox"
          />
          <small>
            {mailbox ? (
              <bdi>{mailbox.email}</bdi>
            ) : (
              "Receives events for all current and future mailboxes."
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
              {h.identityId ? (
                <bdi>{h.email ?? "Mailbox unavailable"}</bdi>
              ) : (
                "All mailboxes"
              )}{" "}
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
            {result?.hook === h.id && (
              <p role={result.error ? "alert" : "status"}>
                <span data-success={!result.error}>
                  {result.error ??
                    "Test delivered. Your endpoint returned a 2xx response."}
                </span>
              </p>
            )}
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
            <>
              <button
                className="secondary"
                disabled={busy || !!testing}
                onClick={() => void testHook(h.id)}
              >
                {testing === h.id ? "Sending…" : "Send test"}
              </button>
              <button
                className="secondary"
                disabled={busy || !!testing}
                onClick={() => setRemove(h.id)}
              >
                Remove
              </button>
            </>
          )}
        </div>
      ))}
    </section>
  );
}

function activityLabel(action: string) {
  if (action === "create_agent") return "Create mailbox";
  if (action === "update_agent") return "Update mailbox";
  if (action === "provision_inboxes") return "Provision mailboxes";
  return action.replaceAll("_", " ");
}

export function Integrations() {
  return (
    <main className="ws-panel history integrations">
      <header className="ws-page-heading">
        <h1>API &amp; Webhooks</h1>
      </header>
      <VaultKeys />
      <Webhooks />
    </main>
  );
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
                    ? "Vault key · " + e.clientId.slice(-8)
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

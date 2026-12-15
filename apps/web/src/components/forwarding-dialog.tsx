import { workspaceRequest } from "@eachid/sdk";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Copy, LockKeyhole, MailPlus, Forward, Plus, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  forwardingPrompt,
  forwardingProviders,
  outlookPrompt,
  type ForwardingProvider,
} from "../lib/forwarding";
import { openOutlook, takeOutlookReturn } from "../lib/outlook-return";
import type { Connection } from "./collections";

type Source = { email: string; provider: "manual" | "outlook"; services: string[] };
type Settings = { destination: string; outlookEnabled: boolean; sources: Source[] };
const path = "/v1/forwarding";

export function ForwardingLink({ compact = false }: { compact?: boolean }) {
  const label = compact ? "Manage forwarding" : "Forwarding";
  return (
    <Link
      className={compact ? "secondary glyph-trigger" : "secondary forwarding-link"}
      to="/workspace"
      search={{ view: "Agents", forwarding: "setup" }}
      aria-label={label}
      title={label}
    >
      <Forward size={17} />
      {!compact && <span>{label}</span>}
    </Link>
  );
}

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(label + " copied");
  } catch {
    toast.error("Allow clipboard access to copy the " + label.toLowerCase() + ".");
  }
}

export function ForwardingDialog({
  api,
  getToken,
  prefix,
  onClose,
}: Connection & {
  prefix: UseQueryResult<{ prefix: string | null }>;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState<ForwardingProvider>("Gmail");
  const [editing, setEditing] = useState<Source | "new">();
  const [removing, setRemoving] = useState<Source>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const assigned = prefix.data?.prefix;
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["forwarding", assigned],
    queryFn: () => workspaceRequest<Settings>(api, getToken, path),
    enabled: !!assigned,
  });
  const { data } = settings;
  const request = <T,>(route: string, body: unknown, method = "POST") =>
    workspaceRequest<T>(api, getToken, path + route, method, body);

  async function run(status: string, action: () => Promise<string>) {
    setBusy(status);
    setError("");
    try {
      const success = await action();
      if (!success) return; // Leaving the page for Microsoft's consent screen.
      toast.success(success);
      setEditing(undefined);
      setRemoving(undefined);
      // A slow first read can overlap Microsoft's return and list stale sources.
      await client.cancelQueries({ queryKey: ["forwarding", assigned] });
      await settings.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Forwarding setup failed.");
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    if (!assigned) return;
    const result = takeOutlookReturn();
    if (!result) return;
    if ("error" in result) return setError(result.error);
    void run("Checking your Outlook rule…", async () => {
      const { email, connected } = await request<{ email: string; connected: boolean }>(
        "/outlook/finish",
        result,
      );
      return email + (connected ? " connected" : " disconnected");
    });
  }, [assigned]);

  function microsoft(disconnect?: string) {
    void run("Opening Microsoft…", async () => {
      const { url } = await request<{ url: string }>(
        "/outlook/start",
        disconnect ? { disconnect } : {},
      );
      openOutlook(url);
      return "";
    });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim().toLowerCase();
    if (editing === "new" && data?.sources.some((s) => s.email === email)) {
      setError("Address already saved. Edit it to change its websites.");
      return;
    }
    const services = String(form.get("services"))
      .split(/[,\s]+/)
      .filter(Boolean);
    void run("Saving address…", async () => {
      await request("/sources", { email, services });
      return "Login address saved";
    });
  }

  function remove(source: Source) {
    if (source.provider === "outlook") return microsoft(source.email);
    void run("Removing address…", async () => {
      await request("/sources", { email: source.email }, "DELETE");
      return "Login address removed";
    });
  }

  const failure = prefix.error ?? settings.error;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Overlay className="editor-backdrop" />
      <Dialog.Content className="editor-dialog forwarding-dialog">
        <section className="ws-card">
          <Dialog.Close className="mail-icon" aria-label="Close forwarding" disabled={!!busy}>
            <X size={18} />
          </Dialog.Close>
          <Dialog.Title>Email forwarding</Dialog.Title>
          <Dialog.Description>
            Use a dedicated account. All new mail your provider forwards, including login codes, is
            visible to agents with workspace mail access.
          </Dialog.Description>
          {failure ? (
            <p role="alert">
              {failure.message}{" "}
              <button
                className="ws-link"
                onClick={() => void (prefix.error ? prefix : settings).refetch()}
              >
                Try again
              </button>
            </p>
          ) : assigned === null ? (
            <p>Connect GitHub in your EachID account settings to reserve your Forward mailbox.</p>
          ) : (
            !data && <p role="status">Loading forwarding settings…</p>
          )}
          {busy && (
            <p className="ws-feedback" role="status">
              {busy}
            </p>
          )}
          {error && !editing && !removing && (
            <p className="ws-feedback" role="alert">
              {error}
            </p>
          )}
          {data && (
            <fieldset disabled={!!busy}>
              <div className="forward-destination">
                <LockKeyhole size={16} aria-hidden />
                <div>
                  <small>Fixed destination</small>
                  <code>{data.destination}</code>
                </div>
                <button
                  className="secondary"
                  onClick={() => void copy(data.destination, "Address")}
                  aria-label="Copy forwarding address"
                  title="Copy forwarding address"
                >
                  <Copy size={15} />
                </button>
              </div>
              {data.outlookEnabled && (
                <section>
                  <h3>Outlook &amp; Hotmail</h3>
                  <p>
                    Approve profile access and mailbox settings in Microsoft to add an inbox
                    redirect rule. EachID discards the token after setup.
                  </p>
                  <div className="forward-controls">
                    <button className="primary" onClick={() => microsoft()}>
                      <MailPlus size={16} /> Connect Outlook
                    </button>
                    <button
                      className="secondary"
                      onClick={() => void copy(outlookPrompt(data.destination), "Outlook prompt")}
                    >
                      <Copy size={15} /> Copy Outlook prompt
                    </button>
                  </div>
                </section>
              )}
              <section>
                <div className="forward-controls">
                  <h3>Set up in your mail app</h3>
                  <a
                    className="ws-link"
                    href="/docs#forwarding"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Setup guide <ArrowUpRight size={14} />
                  </a>
                </div>
                <p>
                  Follow the guide or give the prompt to your browser agent. Keep a copy in the
                  original mailbox.
                </p>
                <div className="forward-controls">
                  <select
                    aria-label="Mail provider"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as ForwardingProvider)}
                  >
                    {forwardingProviders.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                  <button
                    className="secondary"
                    onClick={() =>
                      void copy(forwardingPrompt(provider, data.destination), "Agent prompt")
                    }
                  >
                    <Copy size={15} /> Copy agent prompt
                  </button>
                </div>
              </section>
              <section>
                <div className="forward-controls">
                  <h3>Login addresses</h3>
                  {!editing && !removing && (
                    <button
                      className="ws-link"
                      onClick={() => {
                        setEditing("new");
                        setError("");
                      }}
                    >
                      <Plus size={15} /> Add address
                    </button>
                  )}
                </div>
                <p>
                  Save the original email for each website so agents know which login to use even
                  when mail headers are missing.
                </p>
                {editing ? (
                  <form className="workspace-form" onSubmit={save}>
                    <label>
                      Login email
                      <input
                        type="email"
                        name="email"
                        required
                        maxLength={254}
                        readOnly={editing !== "new"}
                        defaultValue={editing === "new" ? "" : editing.email}
                        autoComplete="off"
                        placeholder="agent@example.com"
                      />
                      {editing === "new" && (
                        <small>Saving an address here does not enable forwarding.</small>
                      )}
                    </label>
                    <label>
                      Websites (optional)
                      <input
                        name="services"
                        defaultValue={editing === "new" ? "" : editing.services.join(", ")}
                        autoComplete="off"
                        placeholder="example.com, example.org"
                      />
                      <small>
                        Separate hostnames with commas. Each site can use one login address.
                      </small>
                    </label>
                    <div className="forward-controls">
                      <button className="primary" type="submit">
                        Save address
                      </button>
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => {
                          setEditing(undefined);
                          setError("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : removing ? (
                  <div>
                    <strong>{removing.email}</strong>
                    <p>
                      {removing.provider === "outlook"
                        ? "Sign in to Microsoft again to remove the EachID rule and forget this address and its websites."
                        : "This forgets the address and its websites. Disable forwarding in your mail app to stop delivery."}
                    </p>
                    <div className="forward-controls">
                      <button className="secondary dns-danger" onClick={() => remove(removing)}>
                        {removing.provider === "outlook"
                          ? "Continue to Microsoft"
                          : "Remove address"}
                      </button>
                      <button
                        className="secondary"
                        onClick={() => {
                          setRemoving(undefined);
                          setError("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  data.sources.map((source) => (
                    <div className="forward-source" key={source.email}>
                      <div>
                        <strong>{source.email}</strong>
                        <small>
                          {source.provider === "outlook" ? "Outlook" : "Manual"}
                          {" · "}
                          {source.services.join(", ") || "No websites"}
                        </small>
                      </div>
                      <button
                        className="ws-link"
                        onClick={() => {
                          setEditing(source);
                          setError("");
                        }}
                      >
                        Edit
                      </button>
                      <button
                        className="ws-link"
                        onClick={() => {
                          setRemoving(source);
                          setError("");
                        }}
                      >
                        {source.provider === "outlook" ? "Disconnect" : "Remove"}
                      </button>
                    </div>
                  ))
                )}
              </section>
            </fieldset>
          )}
          {error && (editing || removing) && (
            <p className="ws-feedback" role="alert">
              {error}
            </p>
          )}
        </section>
      </Dialog.Content>
    </Dialog.Root>
  );
}

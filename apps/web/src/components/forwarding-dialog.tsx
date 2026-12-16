import { workspaceRequest } from "@eachid/sdk";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Copy, LockKeyhole, MailPlus, Forward, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { forwardingPrompt, forwardingProviders, type ForwardingProvider } from "../lib/forwarding";
import { openOutlook, takeOutlookReturn } from "../lib/outlook-return";
import type { Connection } from "./collections";

type Source = { email: string; provider: "manual" | "outlook"; services: string[]; testedAt?: string };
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
  const [removing, setRemoving] = useState<Source>();
  const [editing, setEditing] = useState<Source | "new">();
  const [test, setTest] = useState<{ email: string; subject: string }>();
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
  function delivery(email: string, check = false) {
    void run(check ? "Checking delivery…" : "Preparing test…", async () => {
      const result = await request<{ subject: string; received: boolean }>("/test", { email, check });
      if (check && !result.received)
        throw new Error("No matching message yet. Check again in a moment.");
      setTest(check ? undefined : { email, subject: result.subject });
      return check ? "Test message received" : "Test ready";
    });
  }
  const request = <T,>(route: string, body: unknown, method = "POST") =>
    workspaceRequest<T>(api, getToken, path + route, method, body);

  async function run(status: string, action: () => Promise<string>) {
    setBusy(status);
    setError("");
    try {
      const success = await action();
      if (!success) return; // Leaving the page for Microsoft's consent screen.
      toast.success(success);
      setRemoving(undefined);
      // A slow first read can overlap Microsoft's return and list stale sources.
      await client.cancelQueries({ queryKey: ["forwarding", assigned] });
      await client.invalidateQueries({ queryKey: ["forwarding", "vault"] });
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
      const { url } = await request<{ url: string }>("/outlook/start", disconnect ? { disconnect } : {});
      openOutlook(url);
      return "";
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
          {error && !removing && (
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
                    Approve profile access and mailbox settings in Microsoft to add an inbox redirect
                    rule. EachID discards the token after setup.
                  </p>
                  <div className="forward-controls">
                    <button className="primary" onClick={() => microsoft()}>
                      <MailPlus size={16} /> Connect Outlook
                    </button>
                  </div>
                </section>
              )}
              <section>
                <div className="forward-controls">
                  <h3>Set up with your agent</h3>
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
                  Open your mail provider in your local browser, then paste the prompt into your agent.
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
                      void copy(forwardingPrompt(provider, data.destination), "Forwarding prompt")
                    }
                  >
                    <Copy size={15} /> Copy forwarding prompt
                  </button>
                </div>
              </section>
              <section>
                <div className="forward-controls">
                  <h3>Original addresses</h3>
                  {!editing && !removing && (
                    <button className="ws-link" onClick={() => setEditing("new")}>
                      Add existing email
                    </button>
                  )}
                </div>
                <p>
                  Several addresses can share this inbox. Set up forwarding at each provider and test
                  each address separately.
                </p>
                {editing ? (
                  <form
                    className="workspace-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fields = new FormData(e.currentTarget);
                      const email = String(fields.get("email")).trim().toLowerCase();
                      const services = String(fields.get("services"))
                        .split(/[,\s]+/)
                        .filter(Boolean);
                      if (editing === "new" && data.sources.some((s) => s.email === email)) {
                        setError("This address is already saved. Use Edit to change its websites.");
                        return;
                      }
                      void run("Saving address…", async () => {
                        await request("/sources", { email, services });
                        setEditing(undefined);
                        return "Original address saved";
                      });
                    }}
                  >
                    <label>
                      Original email
                      <input
                        name="email"
                        type="email"
                        required
                        maxLength={254}
                        placeholder="you@outlook.com"
                        readOnly={editing !== "new"}
                        defaultValue={editing === "new" ? "" : editing.email}
                      />
                    </label>
                    <label>
                      Websites (optional)
                      <input
                        name="services"
                        placeholder="example.com, app.example.com"
                        defaultValue={editing === "new" ? "" : editing.services.join(", ")}
                      />
                      <small>You can link the same website to several addresses.</small>
                    </label>
                    <div className="forward-controls">
                      <button className="primary">Save address</button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          setEditing(undefined);
                          setError("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : removing?.provider === "manual" ? (
                  <div>
                    <strong>{removing.email}</strong>
                    <p>
                      Removing this address clears its website links. Your provider rule and saved logins
                      stay in place.
                    </p>
                    <div className="forward-controls">
                      <button
                        className="secondary dns-danger"
                        onClick={() =>
                          void run("Removing address…", async () => {
                            await request("/sources", { email: removing.email }, "DELETE");
                            setTest(undefined);
                            return "Address removed";
                          })
                        }
                      >
                        Remove address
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
                ) : removing ? (
                  <div>
                    <strong>{removing.email}</strong>
                    <p>
                      Sign in to Microsoft again to remove the EachID forwarding rule. Disconnecting also
                      removes the saved address and its website links.
                    </p>
                    <div className="forward-controls">
                      <button className="secondary dns-danger" onClick={() => microsoft(removing.email)}>
                        Continue to Microsoft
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
                          {source.provider === "outlook" ? "Outlook" : "Manual"} ·{" "}
                          {source.testedAt
                            ? "Test received " + new Date(source.testedAt).toLocaleDateString()
                            : "Delivery untested"}
                        </small>
                        <div className="forward-controls">
                          <button className="ws-link" onClick={() => setEditing(source)}>
                            Edit
                          </button>
                          <button className="ws-link" onClick={() => delivery(source.email)}>
                            Test delivery
                          </button>
                        </div>
                        {test?.email === source.email && (
                          <div className="delivery-test">
                            <p>
                              Within 15 minutes, send an email from another mailbox to{" "}
                              <bdi>{source.email}</bdi> with this exact subject.
                            </p>
                            <code>{test.subject}</code>
                            <div className="forward-controls">
                              <button
                                className="ws-link"
                                onClick={() => void copy(test.subject, "Subject")}
                              >
                                Copy subject
                              </button>
                              <button className="ws-link" onClick={() => delivery(source.email, true)}>
                                Check delivery
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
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
          {error && removing && (
            <p className="ws-feedback" role="alert">
              {error}
            </p>
          )}
        </section>
      </Dialog.Content>
    </Dialog.Root>
  );
}

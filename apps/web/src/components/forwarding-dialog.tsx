import { workspaceRequest } from "@eachid/sdk";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Copy, LockKeyhole, MailPlus, Forward, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  forwardingPrompt,
  forwardingProviders,
  outlookPrompt,
  type ForwardingProvider,
} from "../lib/forwarding";
import { openOutlook, takeOutlookReturn } from "../lib/outlook-return";
import type { Connection } from "./collections";

type Source = { email: string; provider: "manual" | "outlook" };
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
  const outlook = data?.sources.filter((source) => source.provider === "outlook") ?? [];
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
              {outlook.length > 0 && (
                <section>
                  <h3>Connected Outlook accounts</h3>
                  {removing ? (
                    <div>
                      <strong>{removing.email}</strong>
                      <p>
                        Sign in to Microsoft again to remove the EachID forwarding
                        rule. Disconnecting also removes the saved address and its website links.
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
                    outlook.map((source) => (
                      <div className="forward-source" key={source.email}>
                        <div><strong>{source.email}</strong></div>
                        <button
                          className="ws-link"
                          onClick={() => {
                            setRemoving(source);
                            setError("");
                          }}
                        >
                          Disconnect
                        </button>
                      </div>
                    ))
                  )}
                </section>
              )}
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

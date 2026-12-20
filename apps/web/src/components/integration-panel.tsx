import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog, Dialog } from "radix-ui";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Globe,
  KeyRound,
  LockKeyhole,
  Mail,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import { CopyButton } from "./agent-setup";

function focusTitle(node: HTMLHeadingElement | null) {
  node?.focus();
}

const panels = {
  keys: {
    title: "Vault API keys",
    icon: KeyRound,
    source: Terminal,
    target: LockKeyhole,
    empty: "No API keys yet",
    action: "New key",
    submit: "Create key",
    summary: "API keys authorize requests. Only a trusted device with the separate Vault key can decrypt logins.",
    guide: "Key permissions",
    anchor: "vault-api-keys",
    secret: "API key",
  },
  webhooks: {
    title: "Email webhooks",
    icon: Webhook,
    source: Mail,
    target: Globe,
    empty: "No webhooks yet",
    action: "New webhook",
    submit: "Add webhook",
    summary: "Send a signed event to your HTTPS endpoint when mail arrives.",
    guide: "Verify signatures",
    anchor: "email-webhooks",
    secret: "signing secret",
  },
};

export function IntegrationPanel({
  kind,
  list,
  create,
  reset,
  fields,
  children,
}: {
  kind: keyof typeof panels;
  list: { data?: unknown[]; isError: boolean; refetch: () => Promise<unknown> };
  create: (form: FormData, releaseFocus: () => void) => Promise<string>;
  reset?: () => void;
  fields: ReactNode;
  children: ReactNode;
}) {
  const panel = panels[kind];
  const { icon: Icon, source: Source, target: Target } = panel;
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState("");
  const count = list.data?.length;
  const guide = (
    <a className="ws-link" href={"/docs#" + panel.anchor}>
      {panel.guide} <ArrowUpRight size={14} aria-hidden />
    </a>
  );
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const value = await create(new FormData(form), () => setOpen(false));
      if (!value) throw new Error("Check your session and try again.");
      setSecret(value);
      void list.refetch();
      void client.invalidateQueries({ queryKey: ["history"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save changes.");
    } finally {
      setBusy(false);
      setOpen(true);
    }
  }
  function close() {
    setOpen(false);
    setError("");
    setSecret("");
    reset?.();
  }
  return (
    <section className="ws-card integration-panel" aria-label={panel.title} data-ph-no-capture="">
      <header>
        <h2>
          {panel.title} {count !== undefined && <span>{count}</span>}
        </h2>
        <Dialog.Root
          open={open}
          onOpenChange={(value) => {
            if (value) setOpen(true);
            else if (!busy && !secret) close();
          }}
        >
          <Dialog.Trigger className="primary" aria-label={panel.action} disabled={busy}>
            <Plus size={16} aria-hidden /> <span>{panel.action}</span>
          </Dialog.Trigger>
          <Dialog.Overlay className="editor-backdrop" />
          <Dialog.Content className="editor-dialog integration-dialog" data-ph-no-capture="">
            <div className="ws-card">
              {secret ? (
                <>
                  <ShieldCheck size={24} aria-hidden />
                  <Dialog.Title tabIndex={-1} ref={focusTitle}>
                    Save your {panel.secret}
                  </Dialog.Title>
                  <Dialog.Description>
                    Copy it to a secure location now. You won’t see it again.
                  </Dialog.Description>
                  <code className="integration-secret" data-private="true">
                    {secret}
                  </code>
                  <div className="integration-actions">
                    <CopyButton value={secret} label="Copy" />
                    <button className="primary" onClick={close}>
                      <Check size={16} aria-hidden /> I saved it
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Dialog.Close className="mail-icon" disabled={busy} aria-label="Close">
                    <X size={17} />
                  </Dialog.Close>
                  <Icon size={24} aria-hidden />
                  <Dialog.Title>{panel.action}</Dialog.Title>
                  <Dialog.Description>{panel.summary}</Dialog.Description>
                  <form
                    className="workspace-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submit(e.currentTarget);
                    }}
                  >
                    <fieldset disabled={busy}>{fields}</fieldset>
                    {error && <p role="alert">{error}</p>}
                    <div className="integration-actions">
                      <Dialog.Close type="button" className="secondary" disabled={busy}>
                        Cancel
                      </Dialog.Close>
                      <button className="primary" disabled={busy}>
                        {busy ? "Saving…" : panel.submit}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Root>
      </header>
      {list.isError && (
        <div role="alert">
          Couldn’t refresh {panel.title.toLowerCase()}.
          <button className="ws-link" onClick={() => void list.refetch()}>
            Retry
          </button>
        </div>
      )}
      {count === undefined ? (
        !list.isError && <p role="status">Loading…</p>
      ) : !count ? (
        <div className="integration-empty">
          <div className="integration-flow" aria-hidden="true">
            <Source size={18} />
            <ChevronRight size={12} />
            <Icon size={26} />
            <ChevronRight size={12} />
            <Target size={18} />
          </div>
          <div>
            <h3>{panel.empty}</h3>
            <p>{panel.summary}</p>
            {guide}
          </div>
        </div>
      ) : (
        <>
          {children}
          <footer>
            <span>
              {kind === "webhooks"
                ? "Tests send a signed webhook.test event. Limit one per workspace every 15 seconds."
                : "Keys only work with this Vault."}
            </span>
            {guide}
          </footer>
        </>
      )}
    </section>
  );
}

export function RemoveIntegration({
  name,
  revoke,
  remove,
  disabled,
}: {
  name: string;
  revoke?: boolean;
  remove: () => Promise<void>;
  disabled?: boolean;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await remove();
      setOpen(false);
      void client.invalidateQueries({ queryKey: [revoke ? "vault-keys" : "webhooks"] });
      void client.invalidateQueries({ queryKey: ["history"] });
    } catch {
      setError(
        revoke
          ? "Couldn’t revoke this key. Try again."
          : "Couldn’t remove this webhook. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setError("");
          setOpen(value);
        }
      }}
    >
      <AlertDialog.Trigger className="secondary integration-remove" disabled={disabled || busy}>
        <Trash2 size={15} aria-hidden /> {revoke ? "Revoke" : "Remove"}
      </AlertDialog.Trigger>
      <AlertDialog.Overlay className="editor-backdrop" />
      <AlertDialog.Content className="editor-dialog integration-dialog">
        <div className="ws-card">
          <AlertDialog.Title>{revoke ? "Revoke API key?" : "Remove webhook?"}</AlertDialog.Title>
          <AlertDialog.Description>
            {revoke ? (
              <>
                Scripts using <strong>{name}</strong> will immediately lose access to your Vault.
              </>
            ) : (
              <>
                EachID will stop sending events to <strong>{name}</strong>.
              </>
            )}
          </AlertDialog.Description>
          {error && <p role="alert">{error}</p>}
          <div className="integration-actions">
            <AlertDialog.Cancel className="secondary" disabled={busy}>
              Cancel
            </AlertDialog.Cancel>
            <button className="secondary danger" disabled={busy} onClick={() => void confirm()}>
              {busy ? "Working…" : revoke ? "Confirm revoke" : "Confirm removal"}
            </button>
          </div>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

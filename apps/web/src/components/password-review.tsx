import { useAuth } from "@clerk/react";
import { apiOrigin, productionApi } from "@eachid/sdk";
import { accountService } from "@eachid/contracts";
import { ArrowUpRight, KeyRound, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountEntry } from "./vault";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;

// Keep credentials out of React state, query caches, redirects and messages.
function usePasswordWrite() {
  const { getToken, userId } = useAuth();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => active.current?.abort(), [userId]);
  async function write(path: string, data: object) {
    if (active.current) return false;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error();
      const response = await fetch(apiOrigin(api) + path, {
        method: "PATCH",
        body: JSON.stringify(data),
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
      });
      if (controller.signal.aborted) return false;
      if (response.ok) return true;
      if (response.status === 409) {
        setError("The saved credential changed. Refresh before trying again.");
        return false;
      }
      throw new Error();
    } catch {
      if (!controller.signal.aborted)
        setError(
          "Couldn’t confirm the update. Check Vault before trying again.",
        );
      return false;
    } finally {
      active.current = null;
      setBusy(false);
    }
  }
  return { write, busy, error, setError };
}

export function PasswordEditor({
  entry,
  close,
  refresh,
}: {
  entry: AccountEntry;
  close: () => void;
  refresh: () => Promise<unknown>;
}) {
  const { write, busy, error, setError } = usePasswordWrite();
  const [recover, setRecover] = useState(false);
  const service = accountService(entry.label);
  const host = service?.key.includes(".") ? service.key : null;
  return (
    <Dialog.Root
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <Dialog.Overlay className="editor-backdrop" />
      <Dialog.Content
        className="editor-dialog password-editor"
        data-ph-no-capture
      >
        <div className="ws-card">
          <Dialog.Close
            className="mail-icon"
            disabled={busy}
            aria-label="Close password editor"
          >
            <X size={18} />
          </Dialog.Close>
          <div className="export-icon">
            <KeyRound size={22} />
          </div>
          <Dialog.Title>Manage password</Dialog.Title>
          <Dialog.Description>
            <bdi>{entry.label}</bdi>
            {entry.forwardLabel && (
              <>
                {" "}
                · <bdi>{entry.forwardLabel}</bdi>
              </>
            )}{" "}
            · <bdi>{entry.mailbox?.email}</bdi>
          </Dialog.Description>
          <div
            className="password-options"
            role="group"
            aria-label="Password action"
          >
            <button
              type="button"
              aria-pressed={!recover}
              onClick={() => setRecover(false)}
            >
              Change password
            </button>
            <button
              type="button"
              aria-pressed={recover}
              onClick={() => setRecover(true)}
            >
              Forgot password
            </button>
          </div>
          <p>
            {recover
              ? "Choose Forgot password on the service’s sign-in page. Check the account and destination before using the latest reset email privately."
              : "Change the password in the service’s security settings first. Vault only updates your saved copy."}
          </p>
          <div className="password-actions">
            {host && (
              <a
                className="ws-link"
                target="_blank"
                rel="noopener noreferrer"
                href={"https://" + host + "/"}
              >
                Open {host} <ArrowUpRight size={14} />
              </a>
            )}
            {recover && (
              <a
                className="ws-link"
                target="_blank"
                rel="noopener noreferrer"
                href={"/workspace?view=Messages&inbox=" + entry.identityId}
              >
                Open inbox <ArrowUpRight size={14} />
              </a>
            )}
          </div>
          <form
            className="workspace-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              const password = data.get("password");
              if (!password || password !== data.get("repeat")) {
                setError("Enter the same new password twice.");
                return;
              }
              if (busy) return;
              form.reset();
              const saved = await write("/v1/vault/" + entry.id + "/password", {
                password: String(password),
                revision: entry.revision,
                reason: recover ? "recovery" : "change",
              });
              if (!saved) return;
              close();
              toast.success("Vault password updated");
              await refresh();
            }}
          >
            <label>
              New password
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                maxLength={8192}
                required
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                name="repeat"
                autoComplete="new-password"
                maxLength={8192}
                required
              />
            </label>
            <label className="custom-domain-option">
              <input type="checkbox" required />
              The service accepted this password.
            </label>
            {error && <span role="alert">{error}</span>}
            <button className="primary" disabled={busy}>
              Update Vault password
            </button>
          </form>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

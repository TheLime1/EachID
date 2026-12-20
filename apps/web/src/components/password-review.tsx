import { useVault } from "./vault-lock";
import { encryptedReplacement, type EncryptedEntry } from "@eachid/sdk";
import { useAuth } from "@clerk/react";
import { useVerifiedAction } from "./fresh-session";
import { apiOrigin, productionApi, workspaceRequest } from "@eachid/sdk";
import { accountService } from "@eachid/contracts";
import { ArrowUpRight, KeyRound, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountEntry } from "./vault";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;

// Keep credentials out of React state, query caches, redirects and messages.
// Clerk can rerun the exact same write after owner verification.
function usePasswordWrite() {
  const { getToken, userId } = useAuth();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => active.current?.abort(), [userId]);
  const submit = useVerifiedAction(
    async (
      path: string,
      method: "POST" | "PATCH",
      body: string,
      signal: AbortSignal,
    ) => {
      const token = await getToken({ skipCache: true });
      if (!token) throw new Error();
      const response = await fetch(apiOrigin(api) + path, {
        method,
        body,
        signal,
        cache: "no-store",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
      });
      if (response.status === 403) return response.json();
      if (response.status === 409) return { conflict: true };
      if (!response.ok) throw new Error();
      return { saved: true };
    },
  );

  async function write(path: string, method: "POST" | "PATCH", data: object) {
    if (active.current) return false;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await submit(
        path,
        method,
        JSON.stringify(data),
        controller.signal,
      );
      if (controller.signal.aborted) return false;
      if (result?.saved) return true;
      if (result?.conflict) {
        setError("The saved credential changed. Refresh before trying again.");
        return false;
      }
      throw new Error();
    } catch {
      if (!controller.signal.aborted)
        setError(
          "Couldn’t confirm the update. Check Vault and verify your identity before trying again.",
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
  const vault = useVault();
  const { getToken } = useAuth();
  const [preparing, setPreparing] = useState(false);
  const { write, busy, error, setError } = usePasswordWrite();
  const [recover, setRecover] = useState(false);
  const service = accountService(entry.label);
  const host = service?.key.includes(".") ? service.key : null;
  return (
    <Dialog.Root
      open={!busy}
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
              if (preparing || busy) return;
              form.reset();
              setPreparing(true);
              try {
                const path = "/v1/vault/" + entry.id;
                const row = await workspaceRequest<EncryptedEntry>(
                  api,
                  getToken,
                  path,
                );
                if (
                  row.id !== entry.id ||
                  row.identityId !== entry.identityId ||
                  accountService(row.label)?.key !== service?.key
                )
                  throw new Error();
                const body = await encryptedReplacement(vault, row, {
                  password: String(password),
                  revision: entry.revision,
                  reason: recover ? "recovery" : "change",
                });
                if (!(await write(path + "/password", "PATCH", body))) return;
              } catch {
                setError(
                  "Couldn’t open this Vault entry. Refresh before trying again.",
                );
                return;
              } finally {
                setPreparing(false);
              }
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
            <button className="primary" disabled={busy || preparing}>
              Update Vault password
            </button>
          </form>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

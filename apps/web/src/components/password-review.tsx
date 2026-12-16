import { useAuth, useReverification } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiOrigin, productionApi, workspaceRequest } from "@eachid/sdk";
import { accountService, type PasswordReviewDetails } from "@eachid/contracts";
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
  const submit = useReverification(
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
        setError(
          "Check for a newer password, an expired request or a running Cloud sign-in. Refresh before trying again.",
        );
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
              form.reset();
              const saved = await write(
                "/v1/vault/" + entry.id + "/password",
                "PATCH",
                {
                  password,
                  revision: entry.revision,
                  reason: recover ? "recovery" : "change",
                },
              );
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
              The service accepted this password. Cancel queued sign-ins for
              this login.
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

export function PasswordReview({ id }: { id: string }) {
  const { getToken } = useAuth();
  const cache = useQueryClient();
  const { write, busy, error } = usePasswordWrite();
  const path = "/v1/password-changes/" + id;
  const query = useQuery({
    queryKey: ["password-change", id],
    queryFn: () => workspaceRequest<PasswordReviewDetails>(api, getToken, path),
    refetchInterval: (q) =>
      ["pending", "approved"].includes(q.state.data?.status ?? "")
        ? 5000
        : false,
  });
  const change = query.data;
  useEffect(() => {
    if (change?.status === "completed" || change?.status === "superseded")
      void cache.invalidateQueries({ queryKey: ["vault"] });
    void cache.invalidateQueries({ queryKey: ["inventory"] });
  }, [change?.status, cache]);
  async function review(approve: boolean) {
    await write(path + "/review", "POST", { approve });
    await query.refetch();
  }
  const pending = change?.status === "pending";
  const approved = change?.status === "approved";
  return (
    <section
      className="ws-card password-review"
      aria-label="Password request"
      data-ph-no-capture
    >
      <div className="ws-card-heading">
        <h2>
          {change?.reason === "recovery"
            ? "Account recovery"
            : "Password change"}
        </h2>
        <a
          href="/workspace?view=Vault"
          className="ws-link"
          aria-label="Close password review"
        >
          <X size={17} />
        </a>
      </div>
      {change ? (
        <>
          <strong>
            <bdi>{change.service}</bdi>
            {change.accountId && (
              <>
                {" "}
                ·{" "}
                <bdi>
                  {[change.accountLabel, change.accountId.slice(0, 8)]
                    .filter(Boolean)
                    .join(" · ")}
                </bdi>
              </>
            )}{" "}
            · <bdi>{change.loginEmail || change.mailbox}</bdi>
          </strong>
          <p>
            Requested by <bdi>{change.clientId}</bdi>
          </p>
          {pending && (
            <p>
              Allow this client to replace one saved Vault password within 15
              minutes. This keeps your username and cancels queued sign-ins for
              this login. The client must change the password on the site
              separately.
            </p>
          )}
          {approved && (
            <p>
              One replacement authorized. Keep reset links and codes private.
              The update is complete when Vault confirms it.
            </p>
          )}
          <p role="status">
            {change.status === "completed"
              ? "Vault password updated"
              : change.status === "superseded"
                ? "The saved login changed. This request is no longer valid."
                : pending || approved
                  ? "Expires " + new Date(change.expiresAt).toLocaleString()
                  : change.status === "declined"
                    ? "Request declined"
                    : "Request expired"}
          </p>
          <div className="password-actions">
            {pending && (
              <button
                className="primary"
                disabled={busy || !!query.error}
                onClick={() => void review(true)}
              >
                Approve once
              </button>
            )}
            {(approved || pending) && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void review(false)}
              >
                {approved ? "Revoke approval" : "Decline"}
              </button>
            )}
            {approved && change.reason === "recovery" && (
              <a
                className="ws-link"
                href={change.inboxUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open inbox <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </>
      ) : (
        !query.error && <p role="status">Loading request…</p>
      )}
      {query.error && (
        <p role="alert">
          Couldn’t check this request. Refresh before continuing.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

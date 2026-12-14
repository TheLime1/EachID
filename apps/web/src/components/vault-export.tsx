import { useAuth, useReverification } from "@clerk/react";
import { apiOrigin } from "@eachid/sdk";
import {
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  TriangleAlert,
  X,
} from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";

type Format = "csv" | "txt";

export function VaultExport({
  api,
  disabled,
}: {
  api: string;
  disabled: boolean;
}) {
  const { getToken, userId } = useAuth();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>("csv");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [userId]);

  // Keep plaintext out of React state, query caches, URLs and error messages.
  const fetchFile = useReverification(
    async (kind: Format, signal: AbortSignal) => {
      const token = await getToken({ skipCache: true });
      if (!token) throw new Error();
      const response = await fetch(apiOrigin(api) + "/v1/vault/export", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ format: kind, confirmPlaintext: true }),
        redirect: "error",
        cache: "no-store",
        signal,
      });
      if (response.status === 403) return response.json();
      if (response.status === 204) return null;
      const mime = kind === "csv" ? "text/csv" : "text/plain";
      if (
        !response.ok ||
        response.headers.get("content-type")?.split(";")[0] !== mime
      )
        throw new Error();
      return response.blob();
    },
  );

  function show(message = "") {
    setConfirmed(false);
    setError(message);
    setOpen(true);
  }
  async function download() {
    if (!confirmed || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    // Release the dialog's focus lock before Clerk opens its verification UI.
    setOpen(false);
    try {
      const file = await fetchFile(format, controller.signal);
      if (controller.signal.aborted) return;
      if (file === null) return show("Your Vault is empty.");
      if (!(file instanceof Blob) || !file.size) throw new Error();
      const url = URL.createObjectURL(file);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "eachid-vault." + format;
        document.body.append(link);
        link.click();
        link.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      if (!controller.signal.aborted)
        show("Export didn’t finish. Verify your identity and try again.");
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => (value ? show() : setOpen(false))}
    >
      <Dialog.Trigger
        className="secondary vault-export-trigger"
        disabled={disabled || busy}
        aria-label={busy ? "Preparing export" : "Export all"}
        title="Export all"
      >
        {busy ? <LoaderCircle size={16} /> : <Download size={16} />}
        <span>{busy ? "Preparing…" : "Export all"}</span>
      </Dialog.Trigger>
      <Dialog.Overlay className="editor-backdrop" />
      <Dialog.Content className="editor-dialog vault-export" data-ph-no-capture>
        <div className="ws-card">
          <Dialog.Close className="mail-icon" aria-label="Close export">
            <X size={18} />
          </Dialog.Close>
          <Dialog.Title>Export all Vault entries</Dialog.Title>
          <Dialog.Description>
            Download websites, usernames or emails, and passwords from all
            pages, even when a search filter is active.
          </Dialog.Description>
          <fieldset>
            <legend>File format</legend>
            {(["csv", "txt"] as const).map((kind) => (
              <label key={kind}>
                <input
                  type="radio"
                  name="format"
                  checked={format === kind}
                  onChange={() => {
                    setFormat(kind);
                    setConfirmed(false);
                  }}
                />
                {kind === "csv" ? (
                  <FileSpreadsheet size={18} />
                ) : (
                  <FileText size={18} />
                )}
                {kind === "csv" ? "CSV" : "Text (.txt)"}
              </label>
            ))}
          </fieldset>
          <div className="vault-export-warning">
            <TriangleAlert size={17} />
            <div>
              <strong>Anyone with this file can read your passwords.</strong>
              <p>
                Keep it private and delete it after use.
                {format === "csv" &&
                  " Import CSV as text. Spreadsheet apps can run formulas or change passwords."}
              </p>
            </div>
          </div>
          <label className="vault-export-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I understand this file is unencrypted.
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="vault-export-actions">
            <Dialog.Close className="secondary">Cancel</Dialog.Close>
            <button
              className="primary"
              disabled={!confirmed || busy}
              onClick={download}
            >
              <Download size={15} /> Download {format.toUpperCase()}
            </button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

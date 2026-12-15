import { toast } from "sonner";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Pencil,
  Trash2,
  UserRound,
} from "lucide-react";
import { accountService } from "@eachid/contracts";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { AgentPicker } from "./collections";
import { AgentTag } from "./agent-tag";
import { PasswordEditor } from "./password-review";
import type { Identity } from "./workspace-overview";

export type AccountEntry = {
  id: string;
  revision: number;
  label: string;
  identityId: string | null;
  createdAt: string;
  mailbox?: Identity | null;
};
type Login = { username: string; password: string } | { value: string };
type Connection = {
  api: string;
  getToken: TokenProvider;
  refresh: () => Promise<unknown>;
};
type Inventory = { entries: AccountEntry[] };

export function LoginFields({ api, getToken }: Omit<Connection, "refresh">) {
  const [service, setService] = useState("");
  const [mailbox, setMailbox] = useState<Identity>();
  const selected = mailbox?.id ?? "";
  const key = accountService(service)?.key;

  return (
    <>
      <label>
        App name or website
        <input
          name="service"
          type="text"
          placeholder="example.com"
          maxLength={2048}
          required
          autoComplete="off"
          value={service}
          onChange={(e) => setService(e.target.value)}
        />
      </label>
      {service.trim() && !key && (
        <small role="alert">
          Enter an app name or a website without credentials.
        </small>
      )}
      <label>
        Mailbox
        <input type="hidden" name="identityId" value={selected} />
        <AgentPicker
          api={api}
          getToken={getToken}
          current={mailbox}
          label="Mailbox"
          empty="Choose a mailbox"
          service={key}
          onChange={setMailbox}
        />
        {mailbox && <small>{mailbox.email}</small>}
      </label>
      <label>
        {mailbox?.isForwarding ? "Login email or username" : "Username (optional)"}
        <input
          name="username"
          autoComplete="off"
          required={mailbox?.isForwarding}
          placeholder={mailbox?.isForwarding ? "Original login for this site" : mailbox?.email ?? "Defaults to the mailbox email"}
          maxLength={254}
        />
        {mailbox?.isForwarding && (
          <small>Use the account you sign in with. The Forward inbox only receives mail.</small>
        )}
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required
          autoComplete="new-password"
          maxLength={8192}
        />
      </label>
    </>
  );
}

function AccountRow({
  entry,
  mailbox,
  edit,
  api,
  getToken,
  refresh,
}: Connection & { entry: AccountEntry; mailbox?: Identity; edit: () => void }) {
  const [login, setLogin] = useState<Login>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const path = "/v1/vault/" + entry.id;
  const generation = useRef(0);
  const legacy = !entry.identityId;
  function hide() {
    generation.current++;
    setLogin(undefined);
    setCopied(undefined);
    setPending(false);
  }
  useEffect(() => {
    const conceal = () => {
      if (document.hidden) hide();
    };
    document.addEventListener("visibilitychange", conceal);
    return () => {
      document.removeEventListener("visibilitychange", conceal);
      generation.current++;
    };
  }, []);
  useEffect(() => {
    if (login) {
      const timer = setTimeout(hide, 30000);
      return () => clearTimeout(timer);
    }
  }, [login]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  async function reveal() {
    const current = ++generation.current;
    setError("");
    setPending(true);
    try {
      const record = await workspaceRequest<Login>(api, getToken, path);
      if (current === generation.current && !document.hidden) setLogin(record);
    } catch {
      if (current === generation.current)
        setError("Couldn’t retrieve this login. Try again.");
    } finally {
      if (current === generation.current) setPending(false);
    }
  }
  async function remove() {
    setPending(true);
    setError("");
    try {
      await workspaceRequest(api, getToken, path, "DELETE");
      toast.success("Vault entry removed");
      await refresh();
    } catch {
      setError("Couldn’t remove this entry. Refresh and try again.");
    } finally {
      setPending(false);
      setConfirm(false);
    }
  }
  const username = login && "username" in login ? login.username : undefined;
  const secret = login && ("password" in login ? login.password : login.value);
  const toggleLabel = login ? "Hide" : legacy ? "Reveal secret" : "Show login";
  function copyButton(label: string, value: string) {
    return (
      <button
        type="button"
        title={"Copy " + label}
        aria-label={"Copy " + label}
        onClick={async () => {
          const current = generation.current;
          try {
            await navigator.clipboard.writeText(value);
            if (generation.current !== current) return;
            setError("");
            setCopied(label);
            toast.success("Copied to clipboard");
          } catch {
            if (generation.current === current)
              setError("Copy unavailable. Select the text to copy it.");
          }
        }}
      >
        {copied === label ? <Check size={15} /> : <Copy size={15} />}
      </button>
    );
  }
  return (
    <article
      className="vault-row"
      data-revealed={!!login}
      aria-label={entry.label}
    >
      <h3 title={entry.label}>{entry.label}</h3>
      {mailbox && <AgentTag agent={mailbox} />}
      <div className="vault-field vault-account" data-ph-no-capture>
        <UserRound size={14} aria-hidden />
        {username !== undefined ? (
          <>
            <code aria-label="Username">{username}</code>
            {copyButton("username", username)}
          </>
        ) : (
          <span>
            {mailbox?.email ?? (legacy ? "Legacy secret" : "Linked mailbox")}
          </span>
        )}
      </div>
      <div className="vault-field vault-secret" data-ph-no-capture>
        <KeyRound size={14} aria-hidden />
        {secret !== undefined ? (
          <>
            <code aria-label={legacy ? "Secret" : "Password"}>{secret}</code>
            {copyButton(legacy ? "secret" : "password", secret)}
          </>
        ) : (
          <span className="vault-mask" aria-hidden>
            ••••••••
          </span>
        )}
      </div>
      {!confirm && (
        <div className="vault-actions">
          <button
            type="button"
            className="vault-eye"
            onClick={login ? hide : reveal}
            disabled={pending}
            aria-label={pending ? "Loading…" : toggleLabel}
            aria-expanded={!!login}
            title={
              login ? "Hide now · Auto-hides after 30 seconds" : toggleLabel
            }
          >
            {pending ? (
              <LoaderCircle size={16} />
            ) : login ? (
              <>
                <EyeOff size={16} />
                <svg className="vault-timer" viewBox="0 0 32 32" aria-hidden>
                  <circle cx="16" cy="16" r="14" pathLength="1" />
                </svg>
                <span className="sr-only">
                  Hides automatically after 30 seconds.
                </span>
              </>
            ) : (
              <Eye size={17} />
            )}
          </button>
          {!legacy && (
            <button
              type="button"
              disabled={pending}
              aria-label={"Manage password for " + entry.label}
              title="Manage password"
              onClick={() => { hide(); edit(); }}
            >
              <Pencil size={15} />
            </button>
          )}
          <button
            type="button"
            className="vault-remove"
            disabled={pending}
            aria-label={"Remove " + entry.label + " from Vault"}
            title="Remove from Vault"
            onClick={() => {
              hide();
              setError("");
              setConfirm(true);
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}
      {confirm && (
        <div className="vault-confirm">
          <span>
            Permanently remove this {legacy ? "secret" : "login"} from Vault?
          </span>
          <button disabled={pending} onClick={() => setConfirm(false)}>
            Cancel
          </button>
          <button disabled={pending} className="vault-remove" onClick={remove}>
            Remove permanently
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export function VaultList({ entries, ...connection }: Inventory & Connection) {
  const [editing, setEditing] = useState<AccountEntry>();
  return (
    <>
      <div className="vault-columns" aria-hidden>
        <span>Service</span>
        <span>Agent</span>
        <span>Mailbox / login</span>
        <span>Password</span>
      </div>
      {entries.map((entry) => (
        <AccountRow
          key={entry.id + ":" + entry.revision}
          entry={entry}
          edit={() => setEditing(entry)}
          mailbox={entry.mailbox ?? undefined}
          {...connection}
        />
      ))}
      {editing && createPortal(
        <PasswordEditor
          entry={editing}
          close={() => setEditing(undefined)}
          refresh={connection.refresh}
        />,
        document.querySelector(".ws-content") ?? document.body,
      )}
    </>
  );
}

import { useAuth } from "@clerk/react";
import { useVerifiedAction } from "./fresh-session";
import { accountService } from "@eachid/contracts";
import { useVault } from "./vault-lock";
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
  Plus,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import {
  apiOrigin,
  openCredential,
  type EncryptedEntry,
  workspaceRequest,
  type TokenProvider,
  type InventoryEntry,
} from "@eachid/sdk";
import { PasswordEditor } from "./password-review";
import type { Identity } from "./workspace-overview";

export type AccountEntry = {
  id: string;
  revision: number;
  label: string;
  identityId: string | null;
  createdAt: string;
  forwardLabel?: string;
  mailbox?: Pick<Identity, "email"> | null;
};
type Login = { username: string; password: string } | { value: string };
type Connection = {
  api: string;
  getToken: TokenProvider;
  refresh: () => Promise<unknown>;
};

export const methods = {
  password: "Password",
  passwordless: "Passwordless",
  sso: "Single sign-on",
  unknown: "Unknown",
};
export const statuses = {
  pending: "Pending",
  active: "Active",
  suspended: "Suspended",
  closed: "Closed",
};
type Edit = (account: InventoryEntry, addPassword?: boolean) => void;

function AccountRow({
  entry,
  account,
  edit,
  manage,
  api,
  getToken,
  refresh,
}: Connection & {
  entry?: AccountEntry;
  account?: InventoryEntry;
  edit?: Edit;
  manage: (entry: AccountEntry) => void;
}) {
  const vault = useVault();
  const { getToken: freshToken } = useAuth();
  const removeVerified = useVerifiedAction(async (url: string) => {
    const token = await freshToken({ skipCache: true });
    if (!token) throw new Error();
    const response = await fetch(url, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
    });
    if (response.status === 403) return response.json();
    return response.status === 204;
  });
  const label = account?.isForwarding
    ? account.service + " · " + (account.accountLabel || account.id.slice(0, 8))
    : (account?.service ?? entry?.label);
  const [login, setLogin] = useState<Login>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const path = entry && "/v1/vault/" + entry.id;
  const generation = useRef(0);
  const legacy = !account;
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
    if (!path) return;
    const current = ++generation.current;
    setError("");
    setPending(true);
    try {
      const row = await workspaceRequest<EncryptedEntry>(api, getToken, path);
      if (
        !entry ||
        row.id !== entry.id ||
        row.identityId !== entry.identityId ||
        row.revision !== entry.revision ||
        (account &&
          accountService(row.label)?.key !==
            accountService(account.service)?.key)
      )
        throw new Error("Vault entry changed.");
      const record = await openCredential(vault, row);
      if (current === generation.current && !document.hidden) setLogin(record);
    } catch {
      if (current === generation.current)
        setError("Couldn’t retrieve this login. Try again.");
    } finally {
      if (current === generation.current) setPending(false);
    }
  }
  async function remove() {
    if (!path) return;
    setPending(true);
    setError("");
    try {
      if ((await removeVerified(apiOrigin(api) + path)) !== true)
        throw new Error();
      toast.success(legacy ? "Secret removed" : "Saved login removed");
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
    <article className="vault-row" data-revealed={!!login} aria-label={label}>
      <div className="vault-service">
        <h3 title={label}>{label}</h3>
        {account && (
          <span className="inventory-status" data-status={account.status}>
            {statuses[account.status]}
          </span>
        )}
      </div>
      <span className="vault-method">
        {account ? methods[account.method] : "Standalone secret"}
      </span>
      {account && (
        <div className="vault-field vault-account" data-ph-no-capture>
          <UserRound size={14} aria-hidden />
          {username !== undefined ? (
            <>
              <code aria-label="Username">{username}</code>
              {copyButton("username", username)}
            </>
          ) : (
            <div>
              {account.isForwarding && account.loginEmail && (
                <bdi>{account.loginEmail}</bdi>
              )}
              {!account.hasPassword &&
                account.username &&
                account.username !== account.loginEmail && (
                  <bdi>{account.username}</bdi>
                )}
              <Link
                className="ws-link"
                to="/workspace"
                title={account.name}
                search={{ view: "Messages", inbox: account.identityId }}
              >
                <bdi>{account.email}</bdi>
              </Link>
            </div>
          )}
        </div>
      )}
      <div
        className={
          entry ? "vault-field vault-secret" : "vault-field vault-missing-login"
        }
        data-ph-no-capture
      >
        {entry ? (
          <>
            <KeyRound size={14} aria-hidden />
            {secret !== undefined ? (
              <>
                <code aria-label={legacy ? "Secret" : "Password"}>
                  {secret}
                </code>
                {copyButton(legacy ? "secret" : "password", secret)}
              </>
            ) : (
              <span
                className="vault-mask"
                aria-label={legacy ? "Secret saved" : "Password saved"}
              >
                ••••••••
              </span>
            )}
          </>
        ) : (
          account &&
          !account.hasPassword && (
            <button
              type="button"
              className="vault-add-password"
              aria-label={"Add password for " + account.service}
              onClick={() => edit?.(account, true)}
            >
              <Plus size={13} /> Add password
            </button>
          )
        )}
      </div>
      {!confirm && (
        <div className="vault-actions">
          {entry && (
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
          )}
          {entry && account && (
            <button
              type="button"
              disabled={pending}
              aria-label={"Manage password for " + label}
              title="Manage password"
              onClick={() => {
                hide();
                manage(entry);
              }}
            >
              <KeyRound size={15} />
            </button>
          )}
          {account && (
            <button
              type="button"
              disabled={pending}
              aria-label={"Edit " + label + " for " + account.email}
              title="Edit account"
              onClick={() => {
                hide();
                edit?.(account);
              }}
            >
              <Pencil size={15} />
            </button>
          )}
          {entry && (
            <button
              type="button"
              className="vault-remove"
              disabled={pending}
              aria-label={
                "Remove " + label + (legacy ? " from Vault" : " login")
              }
              title={legacy ? "Remove secret" : "Remove saved login"}
              onClick={() => {
                hide();
                setError("");
                setConfirm(true);
              }}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      )}
      {confirm && (
        <div className="vault-confirm">
          <span>
            {legacy
              ? "Permanently remove this secret from Vault?"
              : "Permanently remove this saved login? Your account record and mailbox will stay."}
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

type Rows =
  | { accounts: InventoryEntry[]; edit: Edit; secrets?: never }
  | { secrets: AccountEntry[]; accounts?: never; edit?: never };

// Keep recently updated groups first without changing server pagination.
function groupForwardAccounts(rows: InventoryEntry[]) {
  const groups = new Map<string, InventoryEntry[]>();
  for (const row of rows) {
    const key = row.isForwarding
      ? row.identityId + ":" + row.service.toLowerCase()
      : row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups.values()].flat();
}

export function VaultList({
  accounts,
  secrets,
  edit,
  ...connection
}: Rows & Connection) {
  const [editing, setEditing] = useState<AccountEntry>();
  return (
    <>
      <div className="vault-columns" aria-hidden>
        <span>{accounts ? "Service" : "Label"}</span>
        <span>{accounts ? "Sign-in" : "Type"}</span>
        <span>{accounts ? "Login" : ""}</span>
        <span>{accounts ? "Password" : "Secret"}</span>
      </div>
      {accounts &&
        groupForwardAccounts(accounts).map((account) => (
          <AccountRow
            key={[account.id, account.vaultId, account.revision].join(":")}
            account={account}
            edit={edit}
            entry={
              account.vaultId && account.revision != null
                ? {
                    id: account.vaultId,
                    revision: account.revision,
                    label: account.service,
                    forwardLabel: account.isForwarding
                      ? [account.accountLabel, account.loginEmail]
                          .filter(Boolean)
                          .join(" · ") || account.id.slice(0, 8)
                      : undefined,
                    identityId: account.identityId,
                    createdAt: account.createdAt,
                    mailbox: { email: account.email },
                  }
                : undefined
            }
            manage={setEditing}
            {...connection}
          />
        ))}
      {secrets?.map((entry) => (
        <AccountRow
          key={entry.id + ":" + entry.revision}
          entry={entry}
          manage={setEditing}
          {...connection}
        />
      ))}
      {editing &&
        createPortal(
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

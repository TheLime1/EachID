import { useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff, Search, Trash2 } from "lucide-react";
import { accountService } from "@eachid/contracts";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { AgentTag } from "./agent-tag";
import type { Identity } from "./workspace-overview";

export type AccountEntry = {
  id: string;
  label: string;
  identityId: string | null;
  createdAt: string;
};
type Login = { username: string; password: string } | { value: string };
type Connection = {
  api: string;
  getToken: TokenProvider;
  refresh: () => Promise<unknown>;
};
type Inventory = { entries: AccountEntry[]; mailboxes: Identity[] };

export function LoginFields({ entries, mailboxes }: Inventory) {
  const [service, setService] = useState("");
  const [selected, setSelected] = useState("");
  const key = accountService(service)?.key;
  const linked = new Set(
    entries
      .filter(
        (e) => e.identityId && key && accountService(e.label)?.key === key,
      )
      .map((e) => e.identityId),
  );
  const duplicate = linked.has(selected);
  const mailbox = mailboxes.find((item) => item.id === selected);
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
        <select
          name="identityId"
          aria-label="Mailbox"
          required
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="" disabled>
            Choose a mailbox
          </option>
          {mailboxes.map((item) => (
            <option
              key={item.id}
              value={item.id}
              disabled={linked.has(item.id)}
            >
              {item.name} · {item.email}
              {linked.has(item.id) ? " (already linked)" : ""}
            </option>
          ))}
        </select>
      </label>
      {duplicate && (
        <small role="alert">
          This mailbox is already linked. Choose another mailbox.
        </small>
      )}
      <label>
        Username (optional)
        <input
          name="username"
          autoComplete="off"
          placeholder={mailbox?.email ?? "Defaults to the mailbox email"}
          maxLength={254}
        />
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
  api,
  getToken,
  refresh,
}: Connection & { entry: AccountEntry; mailbox?: Identity }) {
  const [login, setLogin] = useState<Login>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const path = "/v1/vault/" + entry.id;
  const generation = useRef(0);
  const legacy = !entry.identityId;
  function hide() {
    generation.current++;
    setLogin(undefined);
    setCopied(false);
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
      await refresh();
    } catch {
      setError("Couldn’t remove this entry. Refresh and try again.");
    } finally {
      setPending(false);
      setConfirm(false);
    }
  }
  const secret = login && ("password" in login ? login.password : login.value);
  return (
    <article className="vault-row">
      <div className="vault-heading">
        <h3>{entry.label}</h3>
        {mailbox && <AgentTag agent={mailbox} />}
      </div>
      <p className="ws-address">
        {mailbox?.email ?? (legacy ? "Legacy secret" : "Linked mailbox")}
      </p>
      {login && (
        <div className="vault-details" data-ph-no-capture>
          {"username" in login && (
            <>
              <span>Login</span>
              <code>{login.username}</code>
            </>
          )}
          <span>{legacy ? "Secret" : "Password"}</span>
          <code>{secret}</code>
          <small>Hides automatically after 30 seconds.</small>
        </div>
      )}
      {confirm ? (
        <>
          <p>
            Remove this saved {legacy ? "secret" : "login"} permanently? This
            only removes the Vault entry.
          </p>
          <div className="vault-actions">
            <button disabled={pending} onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              disabled={pending}
              className="vault-remove"
              onClick={remove}
            >
              Remove permanently
            </button>
          </div>
        </>
      ) : (
        <div className="vault-actions">
          <button onClick={login ? hide : reveal} disabled={pending}>
            {login ? <EyeOff size={15} /> : <Eye size={15} />}
            {pending
              ? "Loading…"
              : login
                ? "Hide"
                : legacy
                  ? "Reveal secret"
                  : "Show login"}
          </button>
          {secret && (
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(secret);
                  setCopied(true);
                } catch {
                  setError("Copy unavailable. Select the text to copy it.");
                }
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "Copied" : legacy ? "Copy secret" : "Copy password"}
            </button>
          )}
          <button
            className="vault-remove"
            disabled={pending}
            aria-label={"Remove " + entry.label + " from Vault"}
            onClick={() => {
              hide();
              setConfirm(true);
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export function VaultList({
  entries,
  mailboxes,
  ...connection
}: Inventory & Connection) {
  const [query, setQuery] = useState("");
  const byId = new Map(mailboxes.map((item) => [item.id, item]));
  const filtered = entries.filter((entry) => {
    const item = byId.get(entry.identityId ?? "");
    return [entry.label, item?.name, item?.email].some((s) =>
      s?.toLowerCase().includes(query.trim().toLowerCase()),
    );
  });
  return (
    <>
      <label className="vault-search">
        <Search size={16} />
        <input
          aria-label="Search accounts"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search services or mailboxes"
        />
      </label>
      <div className="records">
        {filtered.length === 0 && <p>No matching accounts.</p>}
        {filtered.map((entry) => (
          <AccountRow
            key={entry.id}
            entry={entry}
            mailbox={byId.get(entry.identityId ?? "")}
            {...connection}
          />
        ))}
      </div>
    </>
  );
}

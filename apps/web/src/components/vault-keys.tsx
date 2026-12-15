import { useState, type FormEvent } from "react";
import { useAuth, useReverification } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiOrigin, productionApi, workspaceRequest } from "@eachid/sdk";
import { KeyRound, Plus } from "lucide-react";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const path = "/v1/vault-keys";
type Key = {
  id: string;
  name: string;
  suffix: string;
  reveal: boolean;
  save: boolean;
  expiresAt: string;
  lastUsedAt: string | null;
};

export function VaultKeys() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState("");
  const list = useQuery({
    queryKey: ["vault-keys"],
    queryFn: () => workspaceRequest<Key[]>(api, getToken, path),
  });
  const issue = useReverification(async (body: string) => {
    const token = await getToken({ skipCache: true });
    if (!token) throw Error();
    const res = await fetch(apiOrigin(api) + path, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body,
    });
    if (res.status === 403) return res.json();
    if (!res.ok) throw Error();
    return res.json();
  });
  function refresh() {
    void list.refetch();
    void client.invalidateQueries({ queryKey: ["history"] });
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    setError("");
    setBusy(true);
    try {
      const issued = await issue(
        JSON.stringify({
          name: String(values.get("name")).trim(),
          days: Number(values.get("days")),
          reveal: values.has("reveal"),
          save: values.has("save"),
        }),
      );
      if (typeof issued?.token !== "string") throw Error();
      setSecret(issued.token);
      setOpen(false);
      refresh();
    } catch {
      setError(
        "Key creation failed. Verify your session and check your active keys.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(api, getToken, path + "/" + id, "DELETE");
      setRemove("");
      setSecret("");
      refresh();
    } catch {
      setError("Could not revoke the key. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ws-card vault-keys" data-ph-no-capture="">
      <div className="ws-card-heading">
        <h2>Vault API keys</h2>
        {!secret && !open && (
          <button
            className="secondary"
            onClick={() => {
              setOpen(true);
              setError("");
              setRemove("");
            }}
          >
            <Plus size={15} />
            New key
          </button>
        )}
      </div>
      <p>
        Give a script access to this Vault only. All keys can list saved logins
        without passwords.{" "}
        <a className="ws-link" href="/docs#vault">
          API guide
        </a>
      </p>
      {open && (
        <form className="workspace-form key-form" onSubmit={create}>
          <label>
            Key name
            <input
              name="name"
              maxLength={60}
              required
              pattern={".*\\S.*"}
              placeholder="QA machine"
            />
          </label>
          <label>
            Expires in
            <select name="days" defaultValue="30">
              {[1, 7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "day" : "days"}
                </option>
              ))}
            </select>
          </label>
          <label className="key-permission">
            <input name="reveal" type="checkbox" />
            Read passwords, including filtered batches
          </label>
          <label className="key-permission">
            <input name="save" type="checkbox" />
            Save new logins
          </label>
          <div className="ws-heading-actions">
            <button className="primary" disabled={busy}>
              <KeyRound size={15} />
              Create key
            </button>
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {secret && (
        <div className="hook-secret">
          <p>Save this key now. It appears only once.</p>
          <code>{secret}</code>
          <button className="secondary" onClick={() => setSecret("")}>
            I saved it
          </button>
        </div>
      )}
      {(error || list.error) && (
        <p role="alert">{error || "Could not load keys."}</p>
      )}
      {list.data?.map((key) => (
        <div className="history-line" key={key.id}>
          <div>
            <strong>
              {key.name} · ••••{key.suffix}
            </strong>
            <p>
              List{key.reveal ? " · Read passwords" : ""}
              {key.save ? " · Save" : ""} ·{" "}
              {key.lastUsedAt
                ? "Last used " + new Date(key.lastUsedAt).toLocaleString()
                : "Never used"}
            </p>
          </div>
          <span>
            {Date.parse(key.expiresAt) <= Date.now()
              ? "Expired"
              : "Expires " + new Date(key.expiresAt).toLocaleDateString()}
          </span>
          <div className="ws-heading-actions">
            {remove === key.id ? (
              <>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void revoke(key.id)}
                >
                  Confirm revoke
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => setRemove("")}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                className="secondary"
                disabled={busy || !!secret}
                onClick={() => setRemove(key.id)}
              >
                Revoke
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useVerifiedAction } from "./fresh-session";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { IntegrationPanel, RemoveIntegration } from "./integration-panel";

const path = "/workspace/keys";
type Key = {
  id: string;
  name: string;
  suffix: string;
  reveal: boolean;
  save: boolean;
  expiresAt: string;
  lastUsedAt: string | null;
};

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function VaultKeys() {
  const { getToken } = useAuth();
  const [draft, setDraft] = useState<FormData>();
  async function request(method: string, id = "", body?: string) {
    const token = await getToken({ skipCache: method === "POST" });
    if (!token) throw Error("Sign in again to manage your keys.");
    return fetch(path + (id ? "/" + encodeURIComponent(id) : ""), {
      method,
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body,
    });
  }
  const list = useQuery({
    queryKey: ["vault-keys"],
    queryFn: async (): Promise<Key[]> => {
      const response = await request("GET");
      if (!response.ok) throw Error();
      return response.json();
    },
  });
  const issue = useVerifiedAction(async (body: string, releaseFocus: () => void) => {
    const response = await request("POST", "", body);
    if (response.status === 403) {
      // Clerk needs focus outside the Radix dialog during verification.
      releaseFocus();
      return response.json();
    }
    if (response.status === 409) throw Error("Revoke an active key before creating another.");
    if (!response.ok) throw Error("Couldn’t create a key. Check your session and try again.");
    return response.json();
  });
  return (
    <IntegrationPanel
      kind="keys"
      list={list}
      reset={() => setDraft(undefined)}
      create={async (values, releaseFocus) => {
        setDraft(values);
        const key = await issue(
          JSON.stringify({
            name: String(values.get("name")).trim(),
            days: Number(values.get("days")),
            reveal: values.has("reveal"),
            save: values.has("save"),
          }),
          releaseFocus,
        );
        if (typeof key?.token !== "string") throw Error("Verify your session and try again.");
        return key.token;
      }}
      fields={
        <>
          <button
            type="button"
            className="secondary"
            onClick={event => {
              const fields = event.currentTarget.form!.elements;
              (fields.namedItem("name") as HTMLInputElement).value = "Codex on this PC";
              (fields.namedItem("days") as HTMLSelectElement).value = "90";
              (fields.namedItem("reveal") as HTMLInputElement).checked = true;
              (fields.namedItem("save") as HTMLInputElement).checked = false;
            }}
          >
            Use local Codex settings
          </button>
          <small>
            After pairing in EachID Vault Setup on Windows, Codex can read any saved login
            without prompting. Passwords may appear in AI history. Revoke this key here to stop future reads.
          </small>
          <div className="key-settings">
            <label>
              Key name
              <input
                name="name"
                maxLength={60}
                required
                pattern={".*\\S.*"}
                defaultValue={String(draft?.get("name") ?? "")}
                placeholder="QA machine"
              />
            </label>
            <label>
              Expires in
              <select name="days" defaultValue={String(draft?.get("days") ?? 30)}>
                {[1, 7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? "day" : "days"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="key-permissions">
            <legend>Permissions</legend>
            <small>Every key can list saved logins without passwords.</small>
            <label>
              <input name="reveal" type="checkbox" defaultChecked={draft?.has("reveal")} />
              Read encrypted logins individually or in batches
            </label>
            <label>
              <input name="save" type="checkbox" defaultChecked={draft?.has("save")} />
              Save new logins
            </label>
          </fieldset>
        </>
      }
    >
      {list.data?.map((key) => {
        const expired = Date.parse(key.expiresAt) <= Date.now();
        return (
          <article key={key.id} className="integration-row">
            <div>
              <h3>
                <KeyRound size={16} aria-hidden /> <bdi>{key.name}</bdi>{" "}
                <code>••••{key.suffix}</code>
              </h3>
              <p>
                List logins{key.reveal && " · Read encrypted logins"}
                {key.save && " · Save new logins"}
              </p>
            </div>
            <div>
              <span className="integration-state" data-tone={expired ? "warning" : "ok"}>
                {expired ? "Expired" : "Expires"}{" "}
                <time dateTime={key.expiresAt}>{date.format(new Date(key.expiresAt))}</time>
              </span>
              <p>
                {key.lastUsedAt
                  ? "Last used " + new Date(key.lastUsedAt).toLocaleString()
                  : "Never used"}
              </p>
            </div>
            <div className="integration-actions">
              <RemoveIntegration
                revoke
                name={key.name + " ••••" + key.suffix}
                remove={async () => {
                  if ((await request("DELETE", key.id)).status !== 204) throw Error();
                }}
              />
            </div>
          </article>
        );
      })}
    </IntegrationPanel>
  );
}

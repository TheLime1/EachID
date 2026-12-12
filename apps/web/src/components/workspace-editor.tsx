import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { workspaceRequest } from "@eachid/sdk";
import type { TokenProvider } from "@eachid/sdk";
import { Globe2, Inbox, KeyRound, Plus } from "lucide-react";
import { DomainStore, OrderStatus } from "./domain-store";
import type { Identity } from "./workspace-overview";
import { ColorPicker } from "./agent-tag";

const formIcons = { Domains: Globe2, Agents: Inbox, Vault: KeyRound };
type EditorProps = {
  view: keyof typeof formIcons;
  api: string;
  getToken: TokenProvider;
  domain?: string;
  order?: string;
  onSaved: () => Promise<void>;
};

export function WorkspaceEditor({
  view,
  api,
  getToken,
  domain,
  order,
  onSaved,
}: EditorProps) {
  const Icon = formIcons[view];
  const [domainTab, setDomainTab] = useState<"bring" | "buy">("bring");
  const [customAddress, setCustomAddress] = useState(Boolean(domain));
  const createAttempt = useRef<{
    name: string;
    color: string;
    key: string;
  } | null>(null);
  const call = <T,>(path: string, method: string, body: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const [operationError, setOperationError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    if (view === "Agents" && customAddress && domain) {
      values.email = String(values.localPart).trim() + "@" + domain;
      delete values.localPart;
    }
    if (view === "Agents" && customAddress) values.agent = values.name;
    setNotice("");
    setOperationError("");
    // Keep secret values out of the React Query mutation cache.
    setSaving(true);
    try {
      const path = {
        Domains: "/v1/domains",
        Agents: "/v1/identities",
        Vault: "/v1/vault",
      }[view];
      if (view === "Agents" && !customAddress) {
        const name = String(values.name ?? "").trim();
        const color = String(values.color);
        if (
          createAttempt.current?.name !== name ||
          createAttempt.current.color !== color
        ) {
          createAttempt.current = { name, color, key: crypto.randomUUID() };
        }
        const identity = await workspaceRequest<Identity>(
          api,
          getToken,
          "/v1/agents",
          "POST",
          { name, color },
          undefined,
          createAttempt.current.key,
        );
        createAttempt.current = null;
        setNotice(
          identity.name + " created with inbox " + identity.email + ".",
        );
      } else if (view === "Agents") {
        const identity = await call<Identity>(path, "POST", values);
        const routing = {
          ready:
            "NameSilo confirmed the forward. Send a test message to check delivery.",
          customer_managed:
            "At your mail provider, forward this address to the destination below.",
          setup_required:
            "Forwarding needs setup. Check the domain's mail settings before sending mail.",
          retry_needed:
            "NameSilo could not confirm the forward. Retry this same inbox to check again.",
        };
        setNotice(
          identity.email +
            " is in your workspace. " +
            (identity.routingStatus ? routing[identity.routingStatus] : ""),
        );
      } else {
        await call(path, "POST", values);
        setNotice(
          view === "Domains"
            ? "Domain added. Follow its DNS setup below."
            : "Saved.",
        );
      }
      form.reset();
      await onSaved();
    } catch (error) {
      setOperationError(
        error instanceof Error
          ? error.message
          : "The request could not be completed.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="ws-card ws-editor">
      <div className="ws-card-heading">
        <h2>
          {view === "Agents"
            ? "Create an agent"
            : view === "Vault"
              ? "Store a secret"
              : "Add a domain"}
        </h2>
        <Icon size={20} />
      </div>
      {view === "Domains" && (
        <>
          {order && (
            <OrderStatus api={api} getToken={getToken} orderId={order} />
          )}
          <div className="domain-tabs" role="group" aria-label="Domain options">
            <button
              type="button"
              className="secondary"
              aria-pressed={domainTab === "bring"}
              onClick={() => setDomainTab("bring")}
            >
              Bring my domain
            </button>
            <button
              type="button"
              className="secondary"
              aria-pressed={domainTab === "buy"}
              onClick={() => setDomainTab("buy")}
            >
              Buy a domain
            </button>
          </div>
          {domainTab === "buy" ? (
            <DomainStore api={api} getToken={getToken} />
          ) : (
            <p>Enter the domain you own to get its DNS setup instructions.</p>
          )}
        </>
      )}
      {view === "Agents" && (
        <p>
          Give your agent an inbox on <code>@inbox.eachid.dev</code> or use a
          verified domain.
        </p>
      )}
      {(view !== "Domains" || domainTab === "bring") && (
        <form
          className="workspace-form"
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          {view === "Domains" && (
            <label>
              Domain
              <input name="name" required placeholder="mail.example.com" />
            </label>
          )}
          {view === "Agents" && (
            <>
              <label>
                Agent name
                <input
                  name="name"
                  required
                  maxLength={100}
                  placeholder="Research agent"
                />
              </label>
              <ColorPicker />
              <label className="custom-domain-option">
                <input
                  type="checkbox"
                  checked={customAddress}
                  onChange={(event) => setCustomAddress(event.target.checked)}
                />
                Use a verified custom domain
              </label>
              {customAddress && (
                <>
                  <label>
                    Inbox address
                    {domain ? (
                      <span>
                        <input
                          name="localPart"
                          required
                          maxLength={64}
                          placeholder="research"
                          aria-label="Mailbox name"
                        />{" "}
                        @{domain}
                      </span>
                    ) : (
                      <input type="email" name="email" required />
                    )}
                  </label>
                </>
              )}
            </>
          )}
          {view === "Vault" && (
            <>
              <label>
                Label
                <input name="label" required placeholder="API key name" />
              </label>
              <label>
                Secret
                <input
                  name="value"
                  type="password"
                  required
                  autoComplete="new-password"
                />
              </label>
            </>
          )}
          <button type="submit" className="primary" disabled={saving}>
            <Plus size={16} />
            {view === "Domains"
              ? "Add domain"
              : view === "Agents"
                ? "Create agent"
                : "Store secret"}
          </button>
        </form>
      )}
      {operationError && (
        <p className="ws-feedback" role="alert">
          {operationError}
        </p>
      )}
      {notice && (
        <p className="ws-feedback" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

import { Link } from "@tanstack/react-router";
import { accountService } from "@eachid/contracts";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { workspaceRequest } from "@eachid/sdk";
import type { TokenProvider } from "@eachid/sdk";
import { Globe2, Inbox, KeyRound, Plus } from "lucide-react";
import { DomainStore, OrderStatus } from "./domain-store";
import type { Identity } from "./workspace-overview";
import { ColorPicker } from "./agent-tag";
import { LoginFields, type AccountEntry } from "./vault";

const formIcons = { Domains: Globe2, Agents: Inbox, Vault: KeyRound };
type EditorProps = {
  view: keyof typeof formIcons;
  mailboxes: Identity[];
  entries: AccountEntry[];
  api: string;
  getToken: TokenProvider;
  domain?: string;
  verifiedDomains?: string[];
  buy?: string;
  order?: string;
  onSaved: () => Promise<void>;
};

export function WorkspaceEditor({
  view,
  mailboxes,
  entries,
  api,
  getToken,
  domain,
  verifiedDomains,
  buy,
  order,
  onSaved,
}: EditorProps) {
  const Icon = formIcons[view];
  const [formVersion, setFormVersion] = useState(0);
  const [domainTab, setDomainTab] = useState<"bring" | "buy">(buy ? "buy" : "bring");
  const canCreate = !!verifiedDomains?.length;
  const initialDomain = domain && verifiedDomains?.includes(domain) ? domain : verifiedDomains?.[0];
  const createAttempt = useRef<{
    name: string;
    color: string;
    email: string;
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
    setNotice("");
    setOperationError("");
    // Keep secret values out of the React Query mutation cache.
    setSaving(true);
    try {
      const path = {
        Domains: "/v1/domains",
        Agents: "/v1/agents",
        Vault: "/v1/vault",
      }[view];
      if (view === "Agents") {
        const email = String(values.localPart).trim().toLowerCase() + "@" + values.domain;
        const name = String(values.name ?? "").trim();
        const color = String(values.color);
        if (
          createAttempt.current?.name !== name ||
          createAttempt.current.color !== color ||
          createAttempt.current.email !== email
        ) {
          createAttempt.current = { name, email, color, key: crypto.randomUUID() };
        }
        const identity = await workspaceRequest<Identity>(
          api,
          getToken,
          path,
          "POST",
          { name, email, color },
          undefined,
          createAttempt.current.key,
        );
        if (identity.routingStatus !== "retry_needed" && identity.routingStatus !== "setup_required")
          createAttempt.current = null;
        const routing = {
          ready:
            "Forwarding was configured automatically. Send a test message to check delivery.",
          customer_managed:
            "At your mail provider, forward this address to the destination below.",
          setup_required:
            "Forwarding needs setup. Check the domain's mail settings before sending mail.",
          retry_needed:
            "We couldn’t confirm forwarding. Retry with the same details.",
        };
        setNotice(
          identity.email +
            " is in your workspace. " +
            (identity.routingStatus ? routing[identity.routingStatus] : ""),
        );
      } else {
        if (view === "Vault") {
          const service = accountService(String(values.service));
          if (!service) throw new Error("Enter a service name or website.");
          if (!values.identityId || entries.some((entry) =>
            entry.identityId === values.identityId && accountService(entry.label)?.key === service.key
          )) throw new Error("Select a mailbox without a login for this service.");
          values.service = service.label;
        }
        const created = await call<{id: string}>(path, "POST", values);
        if (view === "Domains") {
          await onSaved();
          form.reset();
          requestAnimationFrame(() => document.getElementById("domain-" + created.id)?.focus());
          return;
        }
        setNotice("Login saved to your Vault.");
        if (view === "Vault") setFormVersion(version=>version+1);
      }
      if (!createAttempt.current) form.reset();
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
              ? "Save a login"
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
              Connect existing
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
            <DomainStore api={api} getToken={getToken} initial={buy} />
          ) : null}
        </>
      )}
      {view === "Agents" && !canCreate && verifiedDomains && (
        <>
          <p>Connect a domain you own or buy one through EachID before creating an inbox.</p>
          <Link className="primary" to="/workspace" search={{ view: "Domains" }}>
            Set up a domain
          </Link>
        </>
      )}
      {view === "Vault" && !mailboxes.length && <>
        <p>Create a mailbox before saving your first login.</p>
        <Link className="primary" to="/workspace" search={{ view:"Agents" }}>Create a mailbox</Link>
      </>}
      {(view !== "Domains" || domainTab === "bring") && (view !== "Agents" || canCreate) && (view !== "Vault" || mailboxes.length>0) && (
        <form
          key={view+formVersion}
          className="workspace-form"
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          {view === "Domains" && (
            <label>
              Domain or subdomain
              <input name="name" required placeholder="example.com" autoCapitalize="none"
                spellCheck={false} autoComplete="off" maxLength={253} />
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
              <label>
                Mailbox name
                <input name="localPart" required maxLength={64} placeholder="research"
                  autoCapitalize="none" autoComplete="off" spellCheck={false}
                  pattern="[^@\s]+" title="Enter the part before the @ sign" />
              </label>
              <label>
                Domain
                <select name="domain" required defaultValue={initialDomain}>
                  {verifiedDomains?.map((host) => <option key={host} value={host}>@{host}</option>)}
                </select>
              </label>
            </>
          )}
          {view === "Vault" && <LoginFields entries={entries} mailboxes={mailboxes}/>}
          <button type="submit" className="primary" disabled={saving}>
            <Plus size={16} />
            {view === "Domains"
              ? "Add domain"
              : view === "Agents"
                ? "Create agent"
                : "Save login"}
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

import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import {
  accountService,
  mailboxMaxLength,
  sharedDomain,
  suggestIcon,
  type InboxIcon,
} from "@eachid/contracts";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { workspaceRequest } from "@eachid/sdk";
import type { TokenProvider } from "@eachid/sdk";
import { Globe2, Mailbox, KeyRound, Plus } from "lucide-react";
import type { Identity } from "./workspace-overview";
import { Choice } from "./collections";
import { IconPicker, ColorPicker } from "./agent-tag";
import { LoginFields } from "./vault";

const formIcons = { Domains: Globe2, Agents: Mailbox, Vault: KeyRound };
type EditorProps = {
  view: keyof typeof formIcons;
  mailboxes: Identity[];
  api: string;
  getToken: TokenProvider;
  domain?: string;
  prefix?: string;
  verifiedDomains?: string[];
  onSaved: () => Promise<void>;
};

export function WorkspaceEditor({
  view,
  mailboxes,
  api,
  getToken,
  domain,
  prefix,
  verifiedDomains,
  onSaved,
}: EditorProps) {
  const Icon = formIcons[view];
  const [formVersion, setFormVersion] = useState(0);
  const hosts = prefix
    ? [sharedDomain, ...(verifiedDomains ?? [])]
    : (verifiedDomains ?? []);
  const canCreate = hosts.length > 0;
  const [host, setHost] = useState(
    domain && hosts.includes(domain) ? domain : hosts[0],
  );
  const [icon, setIcon] = useState<InboxIcon>();
  const [nameText, setNameText] = useState("");
  const [mailbox, setMailbox] = useState("");
  const fixedPrefix = host === sharedDomain ? prefix : undefined;
  const reserved = !!fixedPrefix && mailbox.trim().toLowerCase() === "forward";
  const addressFor = (value: string) =>
    (fixedPrefix ? fixedPrefix + "." : "") +
    value.trim().toLowerCase() +
    "@" +
    host;
  const createAttempt = useRef<{
    name: string;
    color: string;
    icon: string;
    email: string;
    key: string;
  } | null>(null);
  const call = <T,>(path: string, method: string, body: unknown) =>
    workspaceRequest<T>(api, getToken, path, method, body);
  const [operationError, setOperationError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || reserved) {
      return;
    }
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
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
        const email = addressFor(mailbox);
        const name = String(values.name ?? "").trim();
        const color = String(values.color);
        const symbol = icon ?? suggestIcon(name);
        if (
          createAttempt.current?.name !== name ||
          createAttempt.current.color !== color ||
          createAttempt.current.icon !== symbol ||
          createAttempt.current.email !== email
        ) {
          createAttempt.current = {
            name,
            email,
            color,
            icon: symbol,
            key: crypto.randomUUID(),
          };
        }
        await workspaceRequest<Identity>(
          api,
          getToken,
          path,
          "POST",
          { name, email, color, icon: symbol },
          undefined,
          createAttempt.current.key,
        );
        createAttempt.current = null;
        setMailbox("");
        setIcon(undefined);
        setNameText("");
        toast.success("Mailbox created", {
          description: "Your mailbox is ready to receive mail.",
        });
      } else {
        if (view === "Vault") {
          const service = accountService(String(values.service));
          if (!service) throw new Error("Enter a service name or website.");
          if (!values.identityId) throw new Error("Select a mailbox.");
          values.service = service.label;
        }
        const created = await call<{ id: string }>(path, "POST", values);
        if (view === "Domains") {
          toast.success("Domain added");
          await onSaved();
          form.reset();
          requestAnimationFrame(() =>
            document.getElementById("domain-" + created.id)?.focus(),
          );
          return;
        }
        toast.success("Login saved to your Vault");
        if (view === "Vault") setFormVersion((version) => version + 1);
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
            ? "Create a mailbox"
            : view === "Vault"
              ? "Save a login"
              : "Add a custom domain"}
        </h2>
        <Icon size={20} />
      </div>
      {view === "Agents" && !canCreate && verifiedDomains && (
        <>
          <p>
            Connect GitHub in your account settings for a free @eachid.email
            address, or verify your own domain.
          </p>
          <Link
            className="primary"
            to="/workspace"
            search={{ view: "Domains" }}
          >
            Set up a domain
          </Link>
        </>
      )}
      {view === "Vault" && !mailboxes.length && (
        <>
          <p>Create a mailbox before saving your first login.</p>
          <Link
            className="primary"
            to="/workspace"
            search={{ view: "Agents", create: "new" }}
          >
            Create a mailbox
          </Link>
        </>
      )}
      {(view !== "Agents" || canCreate) &&
        (view !== "Vault" || mailboxes.length > 0) && (
          <form
            key={view + formVersion}
            className="workspace-form"
            onSubmit={(event) => {
              void submit(event);
            }}
          >
            {view === "Domains" && (
              <label>
                Domain or subdomain
                <input
                  name="name"
                  required
                  placeholder="example.com"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={253}
                />
              </label>
            )}
            {view === "Agents" && (
              <>
                <div className="name-with-icon">
                  <IconPicker
                    icon={icon ?? suggestIcon(nameText)}
                    label="Mailbox icon"
                    onSelect={setIcon}
                  />
                  <label>
                    Display name
                    <input
                      name="name"
                      required
                      maxLength={100}
                      onChange={(e) => setNameText(e.target.value)}
                      placeholder="Research"
                    />
                  </label>
                </div>
                <ColorPicker />
                <label>
                  Domain
                  <Choice
                    label="Domain"
                    value={host}
                    onChange={setHost}
                    items={hosts.map((value) => ({
                      value,
                      label: "@" + value,
                    }))}
                  />
                </label>
                <label>
                  Address before @
                  <span
                    className={fixedPrefix ? "ws-prefixed-name" : undefined}
                  >
                    {fixedPrefix && (
                      <span aria-hidden="true">{fixedPrefix}.</span>
                    )}
                    <input
                      name="localPart"
                      required
                      maxLength={mailboxMaxLength(fixedPrefix)}
                      placeholder="research"
                      value={mailbox}
                      onChange={(event) => setMailbox(event.target.value)}
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      pattern="[a-zA-Z0-9_\-]+([.][a-zA-Z0-9_\-]+)*"
                      title="Use letters, digits, underscores or hyphens, with optional dots between words"
                    />
                  </span>
                </label>
                <output
                  className="ws-address-preview"
                  aria-label="Mailbox address"
                >
                  {addressFor(mailbox || "research")}
                </output>
                <small>
                  You can edit the display name later. This email address is permanent.
                </small>
                {reserved && (
                  <small role="alert">
                    EachID reserves this address for your Forward mailbox. Choose a different address.
                  </small>
                )}
              </>
            )}
            {view === "Vault" && <LoginFields api={api} getToken={getToken} />}
            <button type="submit" className="primary" disabled={saving || reserved}>
              <Plus size={16} />
              {view === "Domains"
                ? "Connect domain"
                : view === "Agents"
                  ? "Create mailbox"
                  : "Save login"}
            </button>
          </form>
        )}
      {operationError && (
        <p className="ws-feedback" role="alert">
          {operationError}
        </p>
      )}
    </section>
  );
}

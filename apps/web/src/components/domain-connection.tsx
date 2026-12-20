import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import { useVerifiedAction } from "./fresh-session";
import { Link } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { toast } from "sonner";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  CircleCheck,
  Clock3,
  Cloud,
  Copy,
  Globe2,
  Mailbox,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { apiOrigin, workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { sharedDomain } from "@eachid/contracts";

// This is an address template, never a customer-owned DNS connection.
export function IncludedDomain({ prefix, mailboxCount }: { prefix: string; mailboxCount?: number }) {
  return (
    <article className="domain-row" aria-label="Included EachID domain">
      <div className="domain-heading">
        <span className="domain-globe"><Globe2 size={21} /></span>
        <div className="domain-label">
          <h3>{prefix}.<span className="domain-placeholder">name</span>@{sharedDomain}</h3>
          <div className="domain-status">
            <span className="dns-ok"><CircleCheck size={13} /> Mail configured</span>
            <span><LockKeyhole size={13} /> Fixed GitHub prefix</span>
            {mailboxCount !== undefined && (
              <span>{mailboxCount} {mailboxCount === 1 ? "mailbox" : "mailboxes"}</span>
            )}
          </div>
        </div>
        <div className="domain-controls">
          <Link className="secondary" to="/workspace" search={{ view: "Agents", domain: sharedDomain }}>
            <Mailbox size={15} /> Create mailbox
          </Link>
        </div>
      </div>
    </article>
  );
}

export type Domain = {
  id: string;
  name: string;
  verifiedAt: string | null;
  routingVerifiedAt: string | null;
  firstVerifiedAt?: string | null;
  lastCheckedAt?: string | null;
  nextCheckAt?: string;
  mailboxCount?: number;
  verification: { name: string; value: string };
};
type DnsRecord = {
  type: "TXT" | "MX";
  name: string;
  host: string | null;
  value: string;
  priority?: number;
  present: boolean | null;
};
type Setup = {
  automatic: boolean;
  routing: {
    status: "ready" | "pending" | "conflict" | "unavailable";
    currentMx: string[];
    message: string;
    records: DnsRecord[];
  };
  cloudflare?: boolean;
  zone: string | null;
  provider: { name: string; settingsUrl: string | null };
  record: DnsRecord;
};
type Approval = { state: string; proof: unknown };
type Result = Approval & { id: string; code: string | null };
type Mode = "delete" | "verify" | "connect" | "cloudflare" | "finish";

function CopyValue({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2400);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Select the text to copy it");
    }
  }
  return (
    <div className="dns-field">
      <code>{value}</code>
      <button type="button" className="dns-icon" aria-label={"Copy " + label}
        title={status || "Copy " + label} onClick={copy}>
        {status === "Copied" ? <Check className="dns-ok" size={15} /> : <Copy size={15} />}
      </button>
      <small role="status">{status}</small>
    </div>
  );
}

function DnsTable({ records, zone }: { records: DnsRecord[]; zone: string | null }) {
  const [full, setFull] = useState(false);
  return (
    <>
      <div className="dns-table-tools">
        <strong>DNS records</strong>
        {zone && <button type="button" className="ws-link" aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? "Show short hosts" : "Show full names"}
        </button>}
      </div>
      <table className="dns-table" aria-label="Required DNS records">
        <thead>
          <tr>
            <th>Type</th><th>{full || !zone ? "Full name" : "Host"}</th><th>Value</th>
            <th>Priority</th><th>TTL</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r, index) => {
            const purpose = index === 0 ? "Ownership" : r.type === "TXT" ? "Routing" : "Mail server " + (index - 1);
            return (
              <tr key={r.name + r.value}>
                <th scope="row">
                  <span className={"dns-type dns-" + r.type}>{r.type}</span>
                  <small>{purpose}</small>
                </th>
                <td data-label={full || !zone ? "Full name" : "Host"}>
                  <CopyValue value={full ? r.name : r.host ?? r.name} label={purpose + " host"} />
                </td>
                <td data-label="Value"><CopyValue value={r.value} label={purpose + " value"} /></td>
                <td data-label="Priority">{r.priority ?? "—"}</td>
                <td data-label="TTL">Auto</td>
                <td>
                  {r.present == null ? <span>Unknown</span> : r.present
                    ? <span className="dns-ok"><CircleCheck size={14} /> Found</span>
                    : <span className="dns-pending"><Clock3 size={14} /> Pending</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function DomainConnection({
  domain,
  api,
  getToken,
}: {
  domain: Domain;
  api: string;
  getToken: TokenProvider;
}) {
  const verified = Boolean(domain.verifiedAt);
  const active = verified && Boolean(domain.routingVerifiedAt);
  const [open, setOpen] = useState(!active);
  const [busy, setBusy] = useState<Mode>();
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");

  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState("");
  const [checkOnReturn, setCheckOnReturn] = useState(false);
  const client = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  const path = "/v1/domains/" + domain.id;
  const setup = useQuery({
    queryKey: ["domain-setup", domain.id, domain.verifiedAt, domain.lastCheckedAt],
    enabled: open,
    queryFn: () => workspaceRequest<Setup>(api, getToken, path + "/setup"),
  });
  const provider = setup.data?.provider;
  const routing = setup.data?.routing;
  const records = setup.data ? [setup.data.record, ...setup.data.routing.records] : [];
  const found = records.filter(r => r.present).length;
  const ready = active && (!setup.data || (setup.data.record.present && routing?.status === "ready"));
  const conflict = routing?.status === "conflict";
  const unknown = records.some(r => r.present == null);
  const cloudflare =
    setup.data?.cloudflare && location.origin === "https://eachid.dev";
  const automatic = !setup.isError && (cloudflare || (setup.data?.automatic && !setup.data.record.present && !conflict && !unknown));
  const inUse = Boolean(domain.mailboxCount);
  const protectedDomain = verified || !!domain.firstVerifiedAt || inUse;
  const { getToken: getFreshToken } = useAuth();
  const disconnect = useVerifiedAction(async (confirmDomain: string) => {
    const token = await getFreshToken({ skipCache: true });
    if (!token) throw new Error("Sign in again to remove this domain.");
    const response = await fetch(apiOrigin(api) + path, {
      method: "DELETE", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ confirmDomain }),
    });
    if (response.status === 403) return response.json();
    if (response.status !== 204) throw new Error("Couldn’t disconnect the domain. Refresh and retry.");
    return true;
  });
  const request = <T,>(suffix: string, data?: unknown) =>
    workspaceRequest<T>(api, getToken, path + suffix, "POST", data);

  async function copyInstructions() {
    const task = {
      domain: domain.name,
      action: "Use prepare_domain to refresh DNS. Explain that Forward Email processes all mail for this hostname. Get owner approval before changing mail. Skip matching records. Stop for conflicting or unavailable DNS. Preserve unrelated records and nameservers. Call verify_domain and wait for both verifiedAt and routingVerifiedAt before creating inboxes.",
      instructions: cloudflare ? "Have the owner select Set up with Cloudflare in EachID Domains."
        : provider?.name === "Namecheap" ? "Use Advanced DNS, Host Records for TXT and Mail Settings → Custom MX for MX. The owner must select Custom MX first." : undefined,
      records,
      routingStatus: routing?.status,
      currentMx: routing?.currentMx,
      zone: setup.data?.zone ?? null,
      provider: provider ?? null,
      verify: {
        method: "POST",
        url: new URL(path + "/verify", api).href,
        authentication: "EachID personal workspace session",
      },
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(task, null, 2));
      setCopied("Instructions copied");
    } catch {
      setCopied("Use the host and value above.");
    }
  }

  async function action(mode: Mode, result?: Result) {
    if (busy) return;
    setBusy(mode);
    setError("");
    setNotice("");
    setCheckOnReturn(false);
    try {
      if (mode === "delete") {
        // Release the dialog focus before Clerk opens its verification prompt.
        setConfirm(false);
        if (protectedDomain) {
          if (name !== domain.name || await disconnect(name) !== true)
            throw new Error("Verify your identity to disconnect this domain.");
        } else {
          await workspaceRequest(api, getToken, path, "DELETE");
        }
        client.removeQueries({ queryKey: ["domain-setup", domain.id] });
        toast.success(inUse ? "Domain disconnected. Existing mailboxes are preserved." : "Domain removed");
      } else if (mode === "cloudflare") {
        const { url, state, proof } = await request<Approval & { url: string }>(
          "/cloudflare/start",
          { setup: "ownership-and-mail" },
        );
        const link = new URL(url);
        if (
          link.origin !== "https://dash.cloudflare.com" ||
          link.pathname !== "/oauth2/auth" ||
          link.username ||
          link.password ||
          link.searchParams.get("state") !== state
        )
          throw new Error("Invalid Cloudflare setup link.");
        sessionStorage.removeItem("eachid.dns.result");
        sessionStorage.setItem(
          "eachid.dns",
          JSON.stringify({ id: domain.id, state, proof }),
        );
        location.assign(link.href);
        return;
      } else if (mode === "connect") {
        const { url } = await request<{ url: string }>("/connect");
        const link = new URL(url);
        if (
          link.origin !== "https://app.goentri.com" ||
          link.username ||
          link.password
        )
          throw new Error("Invalid DNS setup link.");
        location.assign(link.href);
        return;
      } else {
        if (mode === "finish" && result) {
          const { proof, state, code } = result;
          if (!code) {
            setNotice(
              "Cloudflare approval was cancelled. You can retry or add the records manually.",
            );
            return;
          }
          const response = await request<{ saved: boolean; revoked: boolean; conflict: boolean }>(
            "/cloudflare/finish",
            { proof, state, code },
          );
          if (!response.revoked)
            setWarning(
              "Cloudflare didn’t confirm revocation. In Cloudflare, open My Profile → Access Management → Connected Applications and revoke EachID DNS verification.",
            );
          if (!response.saved) {
            setError(response.conflict
              ? "Cloudflare found conflicting DNS records. Nothing was added. Review the existing records or use another hostname."
              : "Couldn’t confirm the Cloudflare change. Check DNS before retrying.");
            await setup.refetch();
            return;
          }
          setNotice("Cloudflare setup complete. Checking public DNS…");
        }
        const updated = await request<Domain>("/verify");
        await client.invalidateQueries({ queryKey: ["domain-setup", domain.id] });
        setNotice(updated.routingVerifiedAt
          ? "Mail routing verified. All mailboxes on this domain share this setup."
          : "Ownership verified. Check the mail records and allow time for DNS updates.");
        if (!updated.routingVerifiedAt) setOpen(true);
      }
      await client.invalidateQueries({ queryKey: ["domains"] });
    } catch (e) {
      setNotice("");
      const reason = mode === "delete" && protectedDomain
        ? "Couldn’t confirm disconnection. Check your domain list and verify your identity if prompted."
        : e instanceof Error ? e.message : "DNS setup failed. Try again.";
      setError(
        reason === "The expected TXT record was not found"
          ? "The TXT record isn’t visible yet. Allow a few minutes for DNS updates, then select Verify DNS."
          : reason,
      );
      if (mode !== "delete") await setup.refetch();
      if (mode === "delete" || mode === "verify" || mode === "finish")
        await client.invalidateQueries({ queryKey: ["domains"] });
    } finally {
      setBusy(undefined);
      setConfirm(false);
    }
  }

  useEffect(() => {

    let result: Result | undefined;
    try {
      result = JSON.parse(
        sessionStorage.getItem("eachid.dns.result") || "null",
      );
      if (!result || result.id !== domain.id) return;
      sessionStorage.removeItem("eachid.dns.result");
    } catch {
      return;
    }
    setOpen(true);
    panel.current?.scrollIntoView({ block: "center" });
    void action("finish", result);
  }, [domain.id, verified]);

  useEffect(() => {
    if (!checkOnReturn || busy) return;
    const check = () => void action("verify");
    window.addEventListener("focus", check, { once: true });
    return () => window.removeEventListener("focus", check);
  }, [checkOnReturn, verified, busy]);

  return (
    <article
      className="domain-row"
      ref={panel}
      tabIndex={-1}
      id={"domain-" + domain.id}
    >
      <div className="domain-heading">
        <span className="domain-globe">
          <Globe2 size={21} />
        </span>
        <div className="domain-label">
          <h3>{domain.name}</h3>
          <div className="domain-status">
            {ready ? (
              <span className="dns-ok">
                <CircleCheck size={13} /> Mail configured
              </span>
            ) : (
              <span className="dns-pending">
                <Clock3 size={13} /> {verified ? "Mail setup needed" : "Pending verification"}
              </span>
            )}
            {(verified || inUse) && (
              <span>
                {domain.mailboxCount ?? 0}{" "}
                {domain.mailboxCount === 1 ? "mailbox" : "mailboxes"}
              </span>
            )}
            {domain.nextCheckAt && (
              <span>
                Next DNS check{" "}
                <time dateTime={domain.nextCheckAt}>
                  {new Date(domain.nextCheckAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                </time>
              </span>
            )}
          </div>
        </div>
        <div className="domain-controls">
          {ready && (
            <Link
              className="secondary"
              to="/workspace"
              search={{ view: "Agents", domain: domain.name }}
            >
              <Mailbox size={15} /> Create mailbox
            </Link>
          )}
          <button
            className="secondary"
            aria-expanded={open}
            aria-controls={"dns-" + domain.id}
            onClick={() => setOpen(!open)}
          >
            DNS setup <ChevronDown size={15} />
          </button>
          <Dialog.Root open={confirm} onOpenChange={(value) => {
            setConfirm(value);
            setName("");
            setError("");
            setCheckOnReturn(false);
          }}>
            <Dialog.Trigger
              className="dns-icon dns-remove"
              disabled={!!busy}
              title={inUse ? "Disconnect domain" : "Remove domain"}
              aria-label={(inUse ? "Disconnect " : "Remove ") + domain.name}
            >
              <Trash2 size={17} />
            </Dialog.Trigger>
            <Dialog.Overlay className="editor-backdrop" />
            <Dialog.Content className="editor-dialog domain-removal" data-ph-no-capture>
              <div className="ws-card">
                <Dialog.Title>{inUse ? "Disconnect" : "Remove"} {domain.name}?</Dialog.Title>
                <Dialog.Description>
                  {inUse && "Incoming mail and recovery emails will stop. Your mailboxes, messages and saved logins will stay in this workspace. "}
                  Your DNS records will stay unchanged. To reconnect, add the domain again and publish both new TXT records.
                </Dialog.Description>
                <form className="workspace-form" onSubmit={(event) => {
                  event.preventDefault();
                  if (!protectedDomain || name === domain.name) void action("delete");
                }}>
                  {protectedDomain && (
                    <label>
                      Type {domain.name} to confirm
                      <input autoComplete="off" autoCapitalize="none" spellCheck={false}
                        value={name} onChange={e => setName(e.target.value)} required />
                      <small>You may need to verify your identity.</small>
                    </label>
                  )}
                  <div className="dns-actions">
                    <Dialog.Close type="button" className="secondary">Cancel</Dialog.Close>
                    <button className="secondary dns-danger" type="submit"
                      disabled={!!busy || (protectedDomain && name !== domain.name)}>
                      {inUse ? "Disconnect domain" : "Remove domain"}
                    </button>
                  </div>
                </form>
              </div>
            </Dialog.Content>
          </Dialog.Root>
        </div>
      </div>
      {open && (
          <div className="dns-setup" id={"dns-" + domain.id}>
            {setup.data && routing ? (
              <>
                <div className="dns-top">
                  <strong>{provider?.name === "DNS provider" ? "Manual setup" : provider?.name + " DNS"}</strong>
                  <span role="status">{setup.isFetching ? "Checking DNS…" : found + " of " + records.length + " found"}</span>
                </div>
                <p>
                  Forward Email handles all incoming mail for <strong>{domain.name}</strong>.
                  {" "}One setup covers every mailbox you create here.
                  {!ready && " Use a separate subdomain to keep your existing email service."}
                </p>
                {conflict && <p className="dns-routing-info" role="alert">
                  {routing.message} {routing.currentMx.length > 0 && "Current MX servers are " + routing.currentMx.join(", ") + "."}
                </p>}
                {(unknown || setup.isError) && <p className="dns-routing-info" role="alert">
                  Couldn’t check all records. Retry before changing DNS.
                </p>}
                {automatic && <p>{cloudflare
                  ? "Approve Zone Read and DNS Write for the Cloudflare account hosting this domain. EachID adds missing TXT and MX records, skips matches and stops on conflicts. It requests access revocation immediately afterward."
                  : "Approve the ownership TXT with your provider, then add the three mail records manually."}</p>}
                {provider?.name === "Namecheap" && !ready && !conflict && !unknown && found < records.length && (
                  <ol className="dns-guide">
                    <li>In <strong>Host Records</strong>, add any missing TXT records. Copy each value exactly, including the dollar sign.</li>
                    <li>Under <strong>Mail Settings → Custom MX</strong>, add any missing mail servers with priority 0. Save all changes.</li>
                  </ol>
                )}
                <div className="dns-actions">
                  {automatic && (
                    <button className="primary" disabled={!!busy}
                      onClick={() => void action(cloudflare ? "cloudflare" : "connect")}>
                      {busy && busy !== "verify" ? <LoaderCircle size={16} /> : <Cloud size={16} />}
                      {cloudflare ? "Set up with Cloudflare" : "Add ownership TXT"} <ArrowUpRight size={14} />
                    </button>
                  )}
                  {provider?.settingsUrl && (
                    <a className="secondary" href={provider.settingsUrl} target="_blank" rel="noreferrer"
                      onClick={() => setCheckOnReturn(true)}>
                      Open {provider.name === "Namecheap" ? "Namecheap Advanced DNS" : provider.name + " DNS"} <ArrowUpRight size={14} />
                    </a>
                  )}
                  <button className="ws-link" onClick={copyInstructions}>
                    <Bot size={16} /> Copy for agent
                  </button>
                  <small role="status">{copied}</small>
                </div>
                <DnsTable records={records} zone={setup.data.zone} />
                <div className="dns-check">
                  <span>{ready ? "Keep all four records in place." : "After saving, allow a few minutes for DNS updates."}</span>
                  <button className={automatic || ready ? "secondary" : "primary"}
                    disabled={!!busy} onClick={() => void action("verify")}>
                    <RefreshCw size={14} />
                    {busy === "verify" || busy === "finish" ? "Checking…" : ready ? "Recheck DNS" : "Verify DNS"}
                  </button>
                </div>
              </>
            ) : setup.isLoading ? <p>Checking DNS…</p> : (
              <button className="secondary" onClick={() => void setup.refetch()}>Retry DNS lookup</button>
            )}
          </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {warning && <p role="alert">{warning}</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

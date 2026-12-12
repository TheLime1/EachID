import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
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
  Inbox,
  LoaderCircle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";

export type Domain = {
  id: string;
  name: string;
  verifiedAt: string | null;
  routingVerifiedAt: string | null;
  mailboxCount?: number;
  verification: { name: string; value: string };
};
type Setup = {
  automatic: boolean;
  routing: {
    status: "ready" | "pending" | "conflict" | "unavailable";
    currentMx: string[];
    message: string;
    records: { type: "TXT" | "MX"; name: string; host: string; value: string; priority?: number }[];
  };
  cloudflare?: boolean;
  zone: string | null;
  provider: { name: string; settingsUrl: string | null };
  record: { host: string | null; name: string; value: string };
};
type Approval = { state: string; proof: unknown };
type Result = Approval & { id: string; code: string | null };
type Mode = "delete" | "verify" | "connect" | "cloudflare" | "finish";

function CopyRecord({ label, value }: { label: string; value: string }) {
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
      <dt>{label}</dt>
      <dd>
        <code>{value}</code>
        <button
          type="button"
          className="dns-icon"
          aria-label={"Copy " + label}
          title={"Copy " + label}
          onClick={copy}
        >
          {status === "Copied" ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </dd>
      <small role="status">{status}</small>
    </div>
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
  const [manual, setManual] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [checkOnReturn, setCheckOnReturn] = useState(false);
  const client = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  const path = "/v1/domains/" + domain.id;
  const setup = useQuery({
    queryKey: ["domain-setup", domain.id, domain.verifiedAt],
    enabled: open,
    queryFn: () => workspaceRequest<Setup>(api, getToken, path + "/setup"),
  });
  const provider = setup.data?.provider;
  const routing = setup.data?.routing;
  const ready = active && (!routing || routing.status === "ready");
  const host = setup.data?.record.host;
  const cloudflare =
    setup.data?.cloudflare && location.origin === "https://eachid.dev";
  const automatic = cloudflare || setup.data?.automatic;
  const inUse = Boolean(domain.mailboxCount);
  const canRemove = !inUse;
  const request = <T,>(suffix: string, data?: unknown) =>
    workspaceRequest<T>(api, getToken, path + suffix, "POST", data);

  async function copyInstructions() {
    const task = {
      domain: domain.name,
      action:
        "Configure mail once for this exact hostname. Add both TXT records and both MX records. Get approval before replacing any current mail service. Preserve unrelated DNS. Verify ownership and routing before creating inboxes.",
      mailRecords: routing?.records,
      currentMx: routing?.currentMx,
      zone: setup.data?.zone ?? null,
      provider: provider ?? null,
      dnsRecord: {
        type: "TXT",
        name: domain.verification.name,
        host: host ?? null,
        value: domain.verification.value,
        ttl: "Automatic",
      },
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
        await workspaceRequest(api, getToken, path, "DELETE");
        client.removeQueries({ queryKey: ["domain-setup", domain.id] });
      } else if (mode === "cloudflare") {
        const { url, state, proof } = await request<Approval & { url: string }>(
          "/cloudflare/start",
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
              "Cloudflare approval was cancelled. You can retry or add the TXT record manually.",
            );
            return;
          }
          const response = await request<{ saved: boolean; revoked: boolean }>(
            "/cloudflare/finish",
            { proof, state, code },
          );
          if (!response.revoked)
            setWarning(
              "Cloudflare didn’t confirm revocation. In Cloudflare, open My Profile → Access Management → Connected Applications and revoke EachID DNS verification.",
            );
          if (!response.saved)
            setNotice(
              "Couldn’t confirm the Cloudflare change. Check the TXT record before retrying.",
            );
          else setNotice("TXT record added. Waiting for public DNS.");
        }
        const updated = await request<Domain>("/verify");
        await client.invalidateQueries({ queryKey: ["domain-setup", domain.id] });
        setNotice(updated.routingVerifiedAt
          ? "Mail routing verified. All inboxes on this domain share this setup."
          : "Ownership verified. Complete the mail records below, then check DNS again.");
        setOpen(!updated.routingVerifiedAt);
      }
      await client.invalidateQueries({ queryKey: ["domains"] });
    } catch (e) {
      const reason =
        e instanceof Error ? e.message : "DNS setup failed. Try again.";
      setError(
        reason === "The expected TXT record was not found"
          ? "The TXT record isn’t visible yet. Allow a few minutes for DNS updates, then select Verify DNS."
          : reason,
      );
      if (mode === "finish" || mode === "cloudflare" || mode === "connect")
        setManual(true);
      if (mode === "delete" || mode === "verify" || mode === "finish")
        await client.invalidateQueries({ queryKey: ["domains"] });
    } finally {
      setBusy(undefined);
      setConfirm(false);
    }
  }

  useEffect(() => {
    if (verified) return;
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
            {verified && (
              <span>
                {domain.mailboxCount ?? 0}{" "}
                {domain.mailboxCount === 1 ? "mailbox" : "mailboxes"}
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
              <Inbox size={15} /> Create inbox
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
          {canRemove && (
            <button
              className="dns-icon dns-remove"
              disabled={!!busy}
              title="Remove domain"
              aria-label={"Remove " + domain.name}
              aria-expanded={confirm}
              onClick={() => {
                setConfirm(!confirm);
                setError("");
                setCheckOnReturn(false);
              }}
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
      </div>
      {confirm ? (
        <div
          className="remove-domain"
          role="group"
          aria-label="Confirm domain removal"
        >
          <strong>Remove {domain.name}?</strong>
          <p>
            This disconnects it from EachID. Your DNS records
            stay unchanged. Adding it again requires a new TXT record.
          </p>
          <div className="dns-actions">
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
            <button
              className="secondary dns-danger"
              disabled={!!busy}
              onClick={() => void action("delete")}
            >
              {busy === "delete" ? "Removing…" : "Remove domain"}
            </button>
          </div>
        </div>
      ) : (
        open && (
          <div className="dns-setup" id={"dns-" + domain.id}>
            <>
                <div className="dns-top">
                  <strong>1. Verify ownership {verified && "✓"}</strong>
                  <span>
                    {setup.isLoading
                      ? "Checking DNS…"
                      : provider?.name === "DNS provider"
                        ? "Manual setup"
                        : provider?.name}
                  </span>
                </div>
                {automatic && (
                  <>
                    <p>
                      {cloudflare
                        ? "Select the Cloudflare account that owns this domain. Zone Read and DNS Write apply to the selected account. EachID adds only the verification TXT, then immediately requests token revocation."
                        : "Approve one verification TXT record with your DNS provider."}
                    </p>
                    <div className="dns-actions">
                      <button
                        className="primary"
                        disabled={!!busy}
                        onClick={() =>
                          void action(cloudflare ? "cloudflare" : "connect")
                        }
                      >
                        {busy && busy !== "verify" ? (
                          <LoaderCircle size={16} />
                        ) : (
                          <Cloud size={16} />
                        )}
                        {cloudflare
                          ? "Add TXT in Cloudflare"
                          : "Connect DNS automatically"}{" "}
                        <ArrowUpRight size={14} />
                      </button>
                      <button
                        className="ws-link"
                        aria-expanded={manual}
                        onClick={() => setManual(!manual)}
                      >
                        {manual ? "Hide manual setup" : "Set up manually"}
                      </button>
                    </div>
                  </>
                )}
                {(!automatic || manual) && (
                  <>
                    <p>
                      {provider?.name === "Namecheap"
                        ? "In Advanced DNS, find Host Records and select Add New Record. Choose TXT Record, paste the host and value, then save with the checkmark."
                        : "Add a TXT record at your DNS provider. Keep the other records unchanged."}
                    </p>
                    <dl className="dns-fields">
                      <div>
                        <dt>Type</dt>
                        <dd>TXT</dd>
                      </div>
                      <CopyRecord
                        label={host ? "Host" : "Full TXT name"}
                        value={host || domain.verification.name}
                      />
                      <CopyRecord
                        label="TXT value"
                        value={domain.verification.value}
                      />
                      <div>
                        <dt>TTL</dt>
                        <dd>Automatic</dd>
                      </div>
                    </dl>
                    {host && (
                      <details>
                        <summary>Need the full record name?</summary>
                        <dl>
                          <CopyRecord
                            label="Full TXT name"
                            value={domain.verification.name}
                          />
                        </dl>
                      </details>
                    )}
                  </>
                )}
                <div className="dns-top dns-routing-title">
                  <strong>2. Route incoming mail</strong>
                  <span>{routing?.status === "ready" ? "Records found" : "Once per domain"}</span>
                </div>
                <p>Forward Email receives all mail for <strong>{domain.name}</strong> and routes it to EachID. Only addresses you create receive messages. Use a dedicated subdomain to keep existing email separate.</p>
                {routing ? (
                  <>
                    {routing.status !== "ready" && (
                      <p className="dns-routing-info">
                        {routing.message} {routing.currentMx.length > 0 && "Current MX: " + routing.currentMx.join(", ")}
                      </p>
                    )}
                    <p>{provider?.name === "Namecheap"
                      ? "Add the routing TXT under Advanced DNS → Host Records. For the root domain, choose Mail Settings → Custom MX and save both mail servers."
                      : "Add the routing TXT, then replace the MX records on this hostname with both servers below. Keep all unrelated DNS records."}</p>
                    {routing.records.map(record => (
                      <dl key={record.value} className="dns-fields">
                        <div><dt>Type</dt><dd>{record.type}</dd></div>
                        <CopyRecord label="Host" value={record.host} />
                        <CopyRecord label={record.type === "TXT" ? "Routing TXT" : "Mail server"} value={record.value} />
                        <div><dt>{record.type === "TXT" ? "TTL" : "Priority"}</dt><dd>{record.priority ?? "Automatic"}</dd></div>
                      </dl>
                    ))}
                  </>
                ) : setup.isLoading ? <p>Checking mail records…</p> : (
                  <button className="secondary" onClick={() => void setup.refetch()}>Retry DNS lookup</button>
                )}
                <div className="dns-actions">
                  {provider?.settingsUrl && (
                    <a className="secondary" href={provider.settingsUrl} target="_blank" rel="noreferrer"
                      onClick={() => setCheckOnReturn(true)}>
                      Open {provider.name === "Namecheap" ? "Namecheap Advanced DNS" : provider.name + " DNS"} <ArrowUpRight size={14} />
                    </a>
                  )}
                  {routing && <button className="ws-link" onClick={copyInstructions}>
                    <Bot size={16} /> Copy for agent
                  </button>}
                  <small role="status">{copied}</small>
                </div>
                <div className="dns-check">
                  <span>Keep both TXT and both MX records in place.</span>
                  <button
                    className={automatic && !manual ? "secondary" : "primary"}
                    disabled={!!busy}
                    onClick={() => void action("verify")}
                  >
                    <RefreshCw size={14} />{" "}
                    {busy === "verify" || busy === "finish"
                      ? "Checking…"
                      : "Verify DNS"}
                  </button>
                </div>
            </>
          </div>
        )
      )}
      {notice && <p role="status">{notice}</p>}
      {warning && <p role="alert">{warning}</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

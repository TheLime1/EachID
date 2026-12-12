import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";

export type Domain = {
  id: string;
  name: string;
  verifiedAt: string | null;
  automaticForwarding: boolean;
  verification: { name: string; value: string };
};
type Setup = {
  automatic: boolean;
  zone: string | null;
  provider: { name: string; settingsUrl: string | null };
  record: { host: string | null; name: string; value: string };
  routing: { message: string };
};
function CopyRecord({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Select and copy the value above.");
    }
  }
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <code>{value}</code>{" "}
        <button
          type="button"
          className="copy-field"
          aria-label={"Copy " + label}
          onClick={copy}
        >
          Copy
        </button>{" "}
        <small role="status">{status}</small>
      </dd>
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
  const [open, setOpen] = useState(!domain.verifiedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const client = useQueryClient();
  const path = "/v1/domains/" + domain.id;
  const setup = useQuery({
    queryKey: ["domain-setup", domain.id, domain.verifiedAt],
    enabled: open,
    queryFn: () => workspaceRequest<Setup>(api, getToken, path + "/setup"),
  });
  const record = setup.data?.record;
  async function copyInstructions() {
    const recordName = domain.verification.name;
    const task = {
      domain: domain.name,
      action:
        "Add this TXT record at the authoritative DNS provider and preserve existing records.",
      zone: setup.data?.zone ?? null,
      provider: setup.data?.provider ?? null,
      dnsRecord: {
        type: "TXT",
        name: recordName,
        host: record?.host ?? null,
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
      setCopied("Instructions copied.");
    } catch {
      setCopied(
        "Use the record shown here or retrieve it from the workspace API.",
      );
    }
  }
  async function action(mode: "verify" | "connect") {
    setBusy(true);
    setError("");
    try {
      if (mode === "connect") {
        const result = await workspaceRequest<{ url: string }>(
          api,
          getToken,
          path + "/connect",
          "POST",
        );
        const u = new URL(result.url);
        if (u.origin !== "https://app.goentri.com" || u.username || u.password)
          throw new Error("Invalid DNS setup link.");
        window.location.assign(u.href);
      } else {
        await workspaceRequest(api, getToken, path + "/verify", "POST");
        await client.invalidateQueries({ queryKey: ["domains"] });
      }
    } catch (e) {
      const reason =
        e instanceof Error ? e.message : "DNS setup failed. Try again.";
      setError(
        reason === "The expected TXT record was not found"
          ? "The TXT record is not visible yet. If you just saved it, wait a few minutes and select Verify DNS again."
          : reason,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <article>
      <h3>{domain.name}</h3>
      <p>
        {domain.verifiedAt
          ? "Ownership verified"
          : "Awaiting ownership verification"}
      </p>
      {domain.verifiedAt && (
        <Link
          className="primary"
          to="/workspace"
          search={{ view: "Agents", domain: domain.name }}
        >
          Create inbox on this domain
        </Link>
      )}{" "}
      {domain.automaticForwarding && domain.verifiedAt ? (
        <p>EachID sets up forwarding automatically when you create an inbox.</p>
      ) : <button
        className="secondary"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide setup" : "Show DNS setup"}
      </button>}
      {open && !(domain.automaticForwarding && domain.verifiedAt) && (
        <div className="dns-setup">
          {domain.verifiedAt ? (
            <div>
              <p>
                Create an inbox above. At your mail provider, forward that one
                address to the destination shown on the agent.
              </p>
              {setup.data?.provider.name === "Namecheap" &&
                setup.data.zone === domain.name && (
                  <p>
                    If you use Namecheap Email Forwarding, open{" "}
                    <a
                      className="copy-field"
                      target="_blank"
                      rel="noreferrer"
                      href={
                        "https://ap.www.namecheap.com/domains/domaincontrolpanel/" +
                        domain.name +
                        "/domain"
                      }
                    >
                      Redirect Email ↗
                    </a>
                    and select <strong>Add Forwarder</strong>.
                  </p>
                )}
            </div>
          ) : (
            <>
              {setup.data?.automatic && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => action("connect")}
                >
                  Connect DNS automatically
                </button>
              )}
              <p>
                Add a TXT record in{" "}
                {setup.data?.provider.name || "your DNS provider"}. Use
                automatic TTL.
              </p>
              {setup.data?.provider.settingsUrl && (
                <a
                  className="secondary"
                  href={setup.data.provider.settingsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open {setup.data.provider.name} DNS
                </a>
              )}
              <dl>
                {record?.host ? (
                  <CopyRecord label="Host" value={record.host} />
                ) : (
                  <CopyRecord
                    label="Full TXT name"
                    value={domain.verification.name}
                  />
                )}
                <CopyRecord
                  label="TXT value"
                  value={domain.verification.value}
                />
              </dl>
              {record?.host && (
                <details>
                  <summary>My provider asks for the full record name</summary>
                  <code>{domain.verification.name}</code>
                </details>
              )}
              <div className="domain-actions">
                <button className="secondary" onClick={copyInstructions}>
                  Copy instructions for my agent
                </button>
                <small role="status">{copied}</small>
              </div>
              <button
                className="primary"
                disabled={busy}
                onClick={() => action("verify")}
              >
                Verify DNS
              </button>
              {setup.error && (
                <p role="status">
                  Provider details are unavailable. You can still publish the
                  TXT record above.
                </p>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </article>
  );
}

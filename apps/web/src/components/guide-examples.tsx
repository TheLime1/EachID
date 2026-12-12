import { useState, type FormEvent } from "react";
import { Tabs } from "radix-ui";
import { Globe2, KeyRound, Play, Unplug } from "lucide-react";
import type { Sample } from "../../compile-guide";
import { shopTlds } from "@eachid/contracts";
import { CopyButton } from "./agent-setup";
import { withIntegrationMarks } from "./integration-name";

export function Examples({
  samples,
  title,
}: {
  samples: Sample[];
  title: string;
}) {
  const [choice, setChoice] = useState(samples[0].label);
  const selected = samples.find((sample) => sample.label === choice)!;
  const copy = (
    <CopyButton
      value={selected.text}
      className="snippet-copy"
      label={"Copy " + choice + " example"}
    />
  );
  if (selected.hint) {
    return (
      <Tabs.Root className="guide-code" value={choice} onValueChange={setChoice}>
        <Tabs.List className="guide-clients" aria-label={title}>
          {samples.map(({ label }) => (
            <Tabs.Trigger key={label} value={label}>
              {label === "Sign in on connect" && <KeyRound size={16} />}
              {label === "Local stdio bridge" && <Unplug size={16} />}
              <span>{withIntegrationMarks(label)}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <div className="code-bar">
          <div className="code-hint" aria-live="polite">
            {withIntegrationMarks(selected.hint)}
          </div>
          {copy}
        </div>
        <Tabs.Content value={choice} key={choice}>
          <div dangerouslySetInnerHTML={{ __html: selected.html }} />
        </Tabs.Content>
      </Tabs.Root>
    );
  }
  return (
    <Tabs.Root value={choice} onValueChange={setChoice} className="guide-code">
      <div className="code-bar">
        <Tabs.List aria-label={title + " examples"}>
          {samples.map(({ label }) => (
            <Tabs.Trigger key={label} value={label}>
              {withIntegrationMarks(label)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {copy}
      </div>
      {samples.map((sample) => (
        <Tabs.Content key={sample.label} value={sample.label}>
          <div dangerouslySetInnerHTML={{ __html: sample.html }} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

export function DomainPrompt() {
  const [input, setInput] = useState("");
  const domain = input.trim().toLowerCase();
  const invalid =
    !!domain &&
    (domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain));
  const prompt = [
    "Help me connect " +
      (domain || "my existing email domain") +
      " to EachID. Confirm the exact hostname and desired address with me first.",
    "Read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md and https://eachid.dev/developer.md. Reuse or add one MCP server at https://api.eachid.dev/mcp. Let me sign in and approve domains:write. Never ask for passwords or tokens.",
    "Use prepare_domain and show me the exact TXT record, host and value before any DNS changes. Ask for approval or walk me through adding it at my DNS provider. Preserve all existing records including MX, SPF, DKIM and DMARC. Do not transfer or buy a domain or change nameservers.",
    "After propagation, use verify_domain. If verification fails, stop and explain what to check. Leave the TXT record in place.",
    "Only if I confirm the agent name and address, request inboxes:write and use create_agent with a fresh UUID idempotencyKey. Reuse it on retries. Check routingStatus and guide me through forwarding just that address to the returned forwardingAddress if required. Ask me to test delivery. Do not read my email.",
  ].join("\n\n");
  return (
    <div className="guide-task">
      <strong>
        <Globe2 size={18} />
        Connect with your AI assistant
      </strong>
      <p>
        Copy a setup prompt for your assistant. You’ll review the DNS record
        before anything changes.
      </p>
      <div className="guide-fields">
        <input
          placeholder="mail.example.com"
          aria-label="Email domain (optional)"
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-invalid={invalid}
        />
        <CopyButton
          label="Copy domain prompt"
          value={prompt}
          disabled={invalid}
          className="primary"
        />
      </div>
      {invalid && (
        <small role="alert">
          Enter a hostname without an email address, protocol or path.
        </small>
      )}
    </div>
  );
}

export function Playground() {
  const [input, setInput] = useState("orbitcrew");
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<{ status: string; body: string }>();
  const q = input.trim().toLowerCase();
  const [name, tld, ...extra] = q.split(".");
  const valid =
    /^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) &&
    !extra.length &&
    (tld === undefined || shopTlds.some((item) => item === tld));
  const path = "/v1/domain-shop/search";
  const url =
    "https://api.eachid.dev" +
    path +
    "?q=" +
    encodeURIComponent(valid ? q : "");
  const command = "curl '" + url + "'";
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!valid || loading) return;
    setLoading(true);
    setResponse(undefined);
    const start = performance.now();
    try {
      const res = await fetch(url, {
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(16000),
      });
      const body = await res.json().catch(() => null);
      setResponse({
        status:
          res.status + " · " + Math.round(performance.now() - start) + " ms",
        body: body
          ? JSON.stringify(body, null, 2)
          : res.status === 429
            ? "Too many requests. Wait a minute before retrying."
            : "No JSON response.",
      });
    } catch {
      setResponse({
        status: "Request failed",
        body: "Check your connection and try again.",
      });
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="guide-code playground">
      <div className="code-bar">
        <strong>GET</strong>
        {path}
      </div>
      <form onSubmit={send}>
        <label htmlFor="lookup">
          Query parameter <code>q</code>
        </label>
        <div className="guide-fields">
          <input
            id="lookup"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setResponse(undefined);
            }}
            disabled={loading}
            aria-invalid={!valid}
            spellCheck={false}
          />
          <button className="primary" disabled={!valid || loading}>
            <Play size={15} />
            {loading ? "Sending…" : "Send request"}
          </button>
        </div>
        {!valid && (
          <small role="alert">
            Enter a name with no extension or use {shopTlds.join(", ")}.
          </small>
        )}
      </form>
      <div className="code-bar">
        cURL
        <CopyButton
          label="Copy cURL example"
          className="snippet-copy"
          value={command}
          disabled={!valid}
        />
      </div>
      <pre tabIndex={0}>{command}</pre>
      <div role="status">
        {response && (
          <div className="code-bar">
            Response <strong>{response.status}</strong>
            <CopyButton
              className="snippet-copy"
              label="Copy response"
              value={response.body}
            />
          </div>
        )}
      </div>
      {response && <pre tabIndex={0}>{response.body}</pre>}
    </div>
  );
}

import { useState } from "react";
import { Tabs } from "radix-ui";
import { Globe2, KeyRound, MailPlus, Unplug } from "lucide-react";
import {
  forwardingPrompt,
  forwardingProviders,
  outlookPrompt,
  type ForwardingProvider,
} from "../lib/forwarding";
import type { Sample } from "../../compile-guide";
import { connectionPrompt, CopyButton } from "./agent-setup";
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
    "Help me connect " + (domain || "my email domain") + " to EachID. Confirm the hostname with me.",
    connectionPrompt,
    "Use prepare_domain to show me the current mail servers, both TXT records and both MX records. Explain how routing affects existing mail and get my approval before making DNS changes.",
    "Guide me through adding the missing records with my provider. Use verify_domain to confirm ownership and routing. Tell me what remains if either check is pending.",
    "Create an inbox only after I confirm the agent name and address. Do not read my email.",
  ].join("\n\n");
  return (
    <div className="guide-task">
      <strong>
        <Globe2 size={18} />
        Connect with your AI assistant
      </strong>
      <p>
        Copy a setup prompt for your assistant. You’ll review the DNS records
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

export function ForwardingPrompt() {
  const [provider, setProvider] = useState<ForwardingProvider>("Gmail");
  const microsoft = provider === "Outlook" || provider === "Hotmail";
  return (
    <div className="guide-task">
      <strong>
        <MailPlus size={18} />
        Set up forwarding with your agent
      </strong>
      <p>
        Paste the prompt into an assistant with local browser or computer access.
        You’ll confirm the addresses and handle sign-in and consent privately.
      </p>
      <div className="guide-fields">
        <select
          aria-label="Forwarding provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value as ForwardingProvider)}
        >
          {forwardingProviders.map((name) => <option key={name}>{name}</option>)}
        </select>
        {microsoft && (
          <CopyButton
            label="Copy Connect Outlook prompt"
            value={outlookPrompt()}
            className="primary"
          />
        )}
        <CopyButton
          label={microsoft ? "Copy manual setup prompt" : "Copy forwarding prompt"}
          value={forwardingPrompt(provider)}
          className={microsoft ? "secondary" : "primary"}
        />
      </div>
    </div>
  );
}

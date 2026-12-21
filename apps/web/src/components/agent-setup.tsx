import { useEffect, useRef, useState } from "react";
import { Check, Copy, Plug, X } from "lucide-react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

const connect = "Reuse my connection to https://api.eachid.dev/mcp. Use the verified EachID skill or load it via get_documentation (topic skill) or direct HTTPS at https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md";
const consent = "If sign-in is needed, explain inboxes:read, mail:read, inboxes:write, domains:write, vault:save and how vault:read gives repeated access to saved usernames and plaintext passwords without another prompt. Request all six together once and wait for my browser approval. Respect my choice.";
const install = "Install both official skills with verification and backups if supported. Otherwise use them for this session. Preserve local edits.";

export const connectionPrompt = [connect, consent, install].join("\n\n");

const prompt = [
  "Connect my personal EachID workspace.",
  connect,
  "If connected, call list_identities with page 1 and verifySetup=true to check all six permissions while verifying the skills. Skip sign-in on success, even for 0 inboxes. Do not read messages or passwords, start browser tasks or change workspace data during setup.",
  consent,
  "After approval, reload EachID or use a fresh connection before checking once more. Explain any remaining access issue and let me decide. Never ask me to paste an API token into chat.",
  install + " Do this while waiting for approval when possible. Flag any installation conflict separately. On success report only the inbox count from total.",
  "For future website tasks only, follow EachID Accounts in my local browser. For requested sign-ins, verify the site and use read_saved_login with the exact service. Confirm ambiguous matches with me and pass the selected credentialId. Leave reset challenges and Vault updates to me. Only use EachID Cloud for an explicitly requested login benchmark.",
].join("\n\n");

export function WorkspaceAgentSetup() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="secondary"
        aria-label="Connect an agent"
        aria-haspopup="dialog"
        title="Connect an agent"
        onClick={() => dialog.current?.showModal()}
      >
        <Plug size={16} />
        <span>Connect an agent</span>
      </button>
      <dialog className="agent-copy" ref={dialog} aria-label="Connect an agent">
        <form method="dialog">
          <strong>Connect an agent</strong>
          <button aria-label="Close"><X size={18} /></button>
        </form>
        <p>Paste the setup prompt into your agent. If you need to sign in, review the six permissions in your browser.</p>
        <div className="agent-setup-actions">
          <AgentSetup className="primary" />
          <a href="/docs#agent-permissions">Review permissions</a>
        </div>
      </dialog>
    </>
  );
}

export function AgentSetup({
  className = "secondary",
  full = false,
}: {
  className?: string;
  full?: boolean;
}) {
  return (
    <CopyButton
      className={className}
      value={full ? skill : prompt}
      label={full ? "Copy skill" : "Copy agent setup"}
      feedback={full ? "Skill copied" : "Paste into your agent"}
      title={
        full
          ? "Copy the EachID skill"
          : "Copy setup instructions to paste into your agent"
      }
    />
  );
}

export function CopyButton({
  value,
  className = "secondary",
  label,
  feedback = "Copied",
  title = label,
  disabled,
}: {
  value: string;
  className?: string;
  label: string;
  feedback?: string;
  title?: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    setCopied(false);
    return () => clearTimeout(timer.current);
  }, [value]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 4000);
    } catch {
      dialog.current?.showModal();
      dialog.current?.querySelector("textarea")?.select();
    }
  }
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => void copy()}
        aria-label={label}
        title={title}
        disabled={disabled}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
        <span aria-live="polite">{copied ? feedback : label}</span>
      </button>
      <dialog className="agent-copy" ref={dialog} aria-label={label}>
        <form method="dialog">
          <strong>{label}</strong>
          <button aria-label="Close">
            <X size={18} />
          </button>
        </form>
        <textarea
          readOnly
          aria-label={label + " text"}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      </dialog>
    </>
  );
}

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Plug, X } from "lucide-react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

export const connectionPrompt = [
  "Follow https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md to set up EachID. Install both official skills using their verification and backup instructions if supported. Otherwise use them for this session. Preserve local edits.",
  "Connect to https://api.eachid.dev/mcp using my authorized session if available. For sign-in, request all six permissions (inboxes:read, mail:read, inboxes:write, domains:write, vault:save and vault:read) together in one browser approval. Explain that vault:read lets you retrieve saved usernames and passwords without another prompt. Wait for me to approve access.",
].join("\n\n");

const prompt = [
  "Connect my personal EachID workspace.",
  connectionPrompt,
  "For future website tasks, use EachID Accounts. Use my local browser for website signups and sign-ins. For signup, privately generate a unique password that follows the form’s rules and use the Accounts skill’s birth-date guidance. For a sign-in I request, verify the website and use read_saved_login with the exact service. If several logins match, confirm the account with me and pass its credentialId. If unavailable, let me enter my password privately. Keep passwords out of replies and logs. Let me save logins in Vault myself. Never ask me to paste an API token into chat. Only use EachID Cloud for an explicitly requested login benchmark. Send me the private approval link and track the same task ID.",
  "Use provision_inboxes when new inboxes are needed. Addresses are permanent. Give parallel Local agents separate inboxes and choose icons by purpose.",
  "For an authorized password change or account recovery, follow EachID Accounts. Let me handle reset challenges and update Vault privately.",
  "For this setup, call list_identities with page 1 and verifySetup=true to check all six permissions. Report only the inbox count from total. If a permission is missing, explain what it allows and let me decide whether to grant it. Do not read messages or passwords, start browser tasks or change workspace data during setup.",
].join("\n\n");

export function AgentAccessNotice() {
  return (
    <p id="agent-access" className="agent-access">
      Approving this connection lets your agent read mail and saved passwords.
      Passwords may appear in AI history.
    </p>
  );
}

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
        <AgentAccessNotice />
        <p>Paste the setup prompt into your agent, then review the six permissions in your browser.</p>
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
      describedBy="agent-access"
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
  describedBy,
}: {
  value: string;
  className?: string;
  label: string;
  feedback?: string;
  title?: string;
  disabled?: boolean;
  describedBy?: string;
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
        aria-describedby={describedBy}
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

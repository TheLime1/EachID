import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

export const connectionPrompt =
  "Download the EachID skill from https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md and install it as eachid if this client supports skills. Reuse a current installation and preserve local edits. If installation is unavailable, load the skill for this session. Confirm how the skill was loaded. Follow the skill and the client instructions at https://eachid.dev/developer.md. Reuse one MCP connection to https://api.eachid.dev/mcp. For a new Codex connection or an upgrade from read-only access, merge the settings without a resource override and use codex mcp login eachid --scopes inboxes:read,mail:read,inboxes:write,domains:write,vault:save as the first sign-in. For a new connection, let me review all five permissions together to manage inboxes, read workspace mail, connect domains and save logins. Never request deletion access. Verify by calling list_identities and report only the count.";

const prompt =
  "Connect my personal EachID workspace. " + connectionPrompt +
  " Do not read email or change workspace data during setup.";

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

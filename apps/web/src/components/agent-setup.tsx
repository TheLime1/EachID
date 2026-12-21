import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

export const connectionPrompt = [
  "Use the current EachID skill from https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md for setup. Install or refresh both official EachID skills if supported, following their backup rules. Preserve local edits. Otherwise use them for this session.",
  "Use my connection to https://api.eachid.dev/mcp if available. For a new connection, let me review the five permissions together for managing inboxes, reading workspace mail, connecting domains and managing account metadata.",
].join("\n\n");

const prompt = [
  "Connect my personal EachID workspace.",
  connectionPrompt,
  "For future website tasks, use EachID Accounts. Use my local browser for website signups and sign-ins. For signup, privately generate a unique password that follows the form’s rules and use the Accounts skill’s birth-date guidance. For sign-in, use read_saved_login for the requested site only if I paired the local EachID Vault connector. Otherwise let me enter my existing password privately. Keep passwords out of replies. Let me save logins in Vault myself. Never ask me to paste an API token into chat. Only use EachID Cloud for an explicitly requested login benchmark. Send me the private approval link and track the same task ID.",
  "Use provision_inboxes when new inboxes are needed. Addresses are permanent. Give parallel Local agents separate inboxes and choose icons by purpose.",
  "For an authorized password change or account recovery, follow EachID Accounts. Let me handle reset challenges and update Vault privately.",
  "For this setup, call list_identities with page 1 and verifySetup=true to check all five permissions. If access is partial, reconnect with all five before reporting success. Otherwise report only the inbox count from total. Do not read messages, start browser tasks or change workspace data.",
].join("\n\n");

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

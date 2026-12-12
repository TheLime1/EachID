import { useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

const prompt =
  "Connect my personal EachID workspace. Read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md and follow its setup steps. Add or reuse just one MCP server at https://api.eachid.dev/mcp. Let me sign in to EachID and approve access, then verify the connection by counting my inboxes. Do not read email or change workspace data during setup.";

export function AgentSetup({
  className = "secondary",
  full = false,
}: {
  className?: string;
  full?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const value = full ? skill : prompt;
  const label = full ? "Copy skill" : "Copy agent setup";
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
        title={
          full
            ? "Copy the EachID skill"
            : "Copy setup instructions to paste into your agent"
        }
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
        <span aria-live="polite">
          {copied ? (full ? "Skill copied" : "Paste into your agent") : label}
        </span>
      </button>
      <dialog className="agent-copy" ref={dialog} aria-label={label}>
        <form method="dialog">
          <strong>Copy and paste into your agent</strong>
          <button aria-label="Close">
            <X size={18} />
          </button>
        </form>
        <textarea
          readOnly
          aria-label="Setup instructions"
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      </dialog>
    </>
  );
}

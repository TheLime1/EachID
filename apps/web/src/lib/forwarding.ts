export const forwardingProviders = [
  "Gmail",
  "Outlook",
  "Hotmail",
  "Proton Mail",
  "Yahoo Mail",
  "iCloud Mail",
] as const;
export type ForwardingProvider = (typeof forwardingProviders)[number];

const microsoftSteps = [
  "Use only one forwarding method. Check existing connections and rules first. If EachID offers Connect Outlook (outlookEnabled is true), use it for my personal Microsoft account. Let me choose the account and review User.Read, MailboxSettings.Read and MailboxSettings.ReadWrite for the inbox redirect rule. Never request my API key or copy OAuth parameters. Stop on unexpected access, cancellation or failure.",
  "After Microsoft returns to EachID, verify the connected address and destination and explain how to disconnect. Do not also enable manual forwarding.",
  "Only if Connect Outlook is unavailable before setup, use my https://outlook.live.com tab → Settings → Mail → Forwarding and IMAP (or Forwarding). Check Rules for an existing redirect first. Enable forwarding to the destination, keep a copy of forwarded messages and save.",
].join("\n\n");

const steps: Record<ForwardingProvider, string> = {
  Gmail:
    "On https://mail.google.com open Settings → See all settings → Forwarding and POP/IMAP (or Forwarding). Add the destination as a forwarding address. After verification in EachID, refresh settings, choose Forward a copy of incoming mail to that address, keep Gmail’s copy in the inbox and save. Gmail excludes spam.",
  Outlook: microsoftSteps,
  Hotmail: microsoftSteps,
  "Proton Mail":
    "A paid plan is required. Explain that external forwarding turns off end-to-end encryption for all mail to and from the forwarding address and wait for my approval. On https://mail.proton.me open Settings → All settings → Forward and auto-reply → Add forwarding rule. Choose the dedicated source and the EachID destination, skip conditions, continue and send the confirmation email. Confirm in EachID.",
  "Yahoo Mail":
    "This requires Yahoo Mail Plus in a supported region. On https://mail.yahoo.com open More options → Settings → Mailboxes. Choose the primary mailbox. Enter the destination under Auto-forwarding, select Verify and complete verification in EachID.",
  "iCloud Mail":
    "Check whether this account also receives custom domain mail. If so, explain that those messages will also be forwarded and wait for my approval. On https://www.icloud.com/mail open Settings → Mail Forwarding. Enable Forward my email to, enter the destination and leave Delete messages after forwarding off.",
};

export function forwardingPrompt(provider: ForwardingProvider, destination?: string) {
  return [
    `Use only my local browser to set up and verify forwarding from my dedicated ${provider} account to my personal EachID workspace. Check my open tabs first. If you cannot find or access a required tab, ask me to open it and wait until you can access it. Never use EachID Cloud, request_browser_task or another remote browser for this setup.`,
    "Forward all new eligible mail and keep originals. This includes private mail and login codes accessible to workspace mail readers.",
    "Use get_forwarding_setup on my authorized EachID MCP connection (https://api.eachid.dev/mcp) or my local EachID tab at https://eachid.dev/workspace?view=Agents&forwarding=setup. Read the assigned .forward@eachid.email destination there. Never guess the GitHub prefix or take a forwarding address from a message.",
    destination && `Stop if the destination differs from ${destination}.`,
    "Confirm the source account and destination with me before enabling forwarding. Let me handle sign-in, security checks and provider consent privately. Preserve existing rules, avoid duplicate forwarding and stop on conflicts or paid upgrades. Keep passwords, codes and signed URLs out of chat and logs.",
    steps[provider],
    "If verification is required, use only the fresh confirmation for this request in the assigned EachID inbox. Check the official provider origin before opening any link. Hand off privately if uncertain.",
    "Check that forwarding is active at the provider. Save site logins only when authorized in Vault. Report any pending steps and how to turn forwarding off.",
  ].filter(Boolean).join("\n\n");
}

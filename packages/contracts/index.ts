import { z } from "zod";

export const sharedDomain = "eachid.email";
// Shared inboxes arrive directly. Custom mailboxes need space for a forwarding key.
export const mailboxMaxLength = (prefix?: string) => prefix ? 64 - prefix.length - 1 : 41;

// A URL identifies a service by host, never by a path, query or fragment.
// Service names are opaque. Do not guess a domain from a brand name.
export function accountService(input: string) {
  const service = input.trim().normalize("NFKC").replace(/\s+/g, " ");
  if (!service || service.length > 2048) return null;
  if (!/[.:/@?#\\]/.test(service)) {
    return service.length <= 160 && /^[\p{L}\p{N}][\p{L}\p{N} &+'_-]*$/u.test(service)
      ? { label: service, key: service.toLowerCase() }
      : null;
  }
  try {
    if (service.includes("\\")) return null;
    const url = new URL(/^https?:\/\//i.test(service) ? service : "https://" + service);
    const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
    if (url.username || url.password || url.port || host.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host)) return null;
    return { label: host, key: host };
  } catch {
    return null;
  }
}

export const accountInput = z.strictObject({
  service: z.string().trim().min(1).max(2048).describe("Service name or website. Prefer the same hostname for every login."),
  identityId: z.uuid().describe("Mailbox ID from list_identities"),
  username: z.string().trim().max(254).optional().describe("Website username. Defaults to loginEmail for Forward, otherwise the mailbox email."),
  loginEmail: z.email().max(254).toLowerCase().refine(value => !value.endsWith("@" + sharedDomain)).optional().describe("Original external address for the Forward mailbox only."),
  accountLabel: z.string().trim().min(1).max(80).optional().describe("Non-secret Forward account nickname visible to agents."),
  accountId: z.uuid().optional().describe("Select an existing registration when adding its first password."),
  password: z.string().min(1).max(8192).describe("Password for the approved account. Never print or log it."),
});

export const inventoryStatus = z.enum(["pending", "active", "suspended", "closed"]);
export const inventoryMethod = z.enum(["password", "passwordless", "sso", "unknown"]);
export const inventoryDetails = z.strictObject({status: inventoryStatus, method: inventoryMethod});
export const inventoryInput = accountInput.pick({ identityId: true, service: true, loginEmail: true, accountLabel: true }).extend(inventoryDetails.shape);

export const passwordReason = z.enum(["change", "recovery"]);
export const passwordRequest = accountInput.pick({ identityId: true, service: true, accountId: true }).extend({
  reason: passwordReason,
  idempotencyKey: z.uuid(),
});
export const passwordReplacement = accountInput.pick({ password: true }).extend({
  revision: z.number().int().positive(),
  reason: passwordReason,
});
export type PasswordChange = {
  accountId?: string;
  accountLabel?: string | null;
  id: string;
  identityId: string;
  service: string;
  reason: z.infer<typeof passwordReason>;
  status: "pending" | "approved" | "declined" | "expired" | "completed" | "superseded";
  expiresAt: string;
  url: string;
  inboxUrl: string;
};
export type PasswordReviewDetails = PasswordChange & { clientId: string; mailbox: string; loginEmail?: string | null };


export const inboxIcons = ["bot","inbox","gamepad","trash","globe","code","terminal","briefcase","book","research","shopping","card","wallet","chart","music","film","camera","palette","travel","home","heart","shield","key","cloud","messages","rocket","flask","star","news","calendar"] as const;
export type InboxIcon = (typeof inboxIcons)[number];
export const inboxIcon = z.enum(inboxIcons);
export function suggestIcon(name: string): InboxIcon {
  const subjects: [RegExp, InboxIcon][] = [
    [/trash|junk|spam|throwaway|disposable/i,"trash"], [/gam(e|ing)|steam|xbox|playstation/i,"gamepad"],
    [/test|benchmark|sandbox|experiment/i,"flask"], [/github|gitlab|coding|dev|code/i,"code"],
    [/shop|store|amazon|order/i,"shopping"], [/research|search/i,"research"], [/bank|finance|budget/i,"wallet"],
    [/work|business|client/i,"briefcase"], [/security|privacy/i,"shield"], [/cloud|hosting/i,"cloud"],
    [/news|newsletter/i,"news"], [/mail|inbox/i,"inbox"], [/music|spotify/i,"music"],
    [/travel|flight/i,"travel"], [/chat|social/i,"messages"], [/movie|video/i,"film"],
    [/book|learn|school/i,"book"], [/design|artwork/i,"palette"], [/photo/i,"camera"],
  ];
  return subjects.find(([pattern]) => pattern.test(name))?.[1] ?? "bot";
}

export const inboxColors = ["lime", "teal", "blue", "violet", "pink", "orange", "amber"] as const;
export type InboxColor = (typeof inboxColors)[number];

export const identitySchema = z.object({
  id: z.string(),
  isForwarding: z.boolean().optional(),
  name: z.string(),
  email: z.email(),
  agent: z.string(),
  icon: inboxIcon.optional(),
  color: z.enum(inboxColors).optional(),
  domain: z.string(),
});
export type Identity = z.infer<typeof identitySchema>;
export const identities = identitySchema.array().parse([
  {
    id: "id_001",
    name: "Research",
    email: "research@atlas.example",
    agent: "Research agent",
    domain: "atlas.example",
  },
  {
    id: "id_002",
    name: "Developer",
    email: "developer@atlas.example",
    agent: "Build agent",
    domain: "atlas.example",
  },
  {
    id: "id_003",
    name: "Testing",
    email: "qa@lab.example",
    agent: "QA agent",
    domain: "lab.example",
  },
]);
export const messages = [
  {
    subject: "Workspace invitation",
    inbox: identities[0]!.email,
    sender: "Atlas Studio",
    time: "09:42",
    kind: "Invitation",
    body: "The research identity has been invited to the Atlas Studio sample workspace.",
  },
  {
    subject: "Build completed",
    inbox: identities[1]!.email,
    sender: "Build Lab",
    time: "09:38",
    kind: "Notification",
    body: "The sample build completed and its artifacts are available.",
  },
  {
    subject: "Email address confirmed",
    inbox: identities[2]!.email,
    sender: "Test Bench",
    time: "09:31",
    kind: "Verification",
    body: "The test identity completed the sample email verification.",
  },
];
export const accounts = [
  { name: "Atlas Studio", identity: identities[0], status: "Invited" },
  { name: "Build Lab", identity: identities[1], status: "Verified" },
  { name: "Test Bench", identity: identities[2], status: "Verified" },
];

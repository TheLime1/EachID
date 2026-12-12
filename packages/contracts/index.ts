import { z } from "zod";

export const shopTlds = ["lol", "cc", "xyz", "top", "fun", "ink", "icu"] as const;

export const inboxColors = ["lime", "teal", "blue", "violet", "pink", "orange", "amber"] as const;
export type InboxColor = (typeof inboxColors)[number];

export const identitySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  agent: z.string(),
  color: z.enum(inboxColors).optional(),
  domain: z.string(),
  forwardingAddress: z.email().nullable().optional(),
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
    inbox: identities[0].email,
    sender: "Atlas Studio",
    time: "09:42",
    kind: "Invitation",
    body: "The research identity has been invited to the Atlas Studio sample workspace.",
  },
  {
    subject: "Build completed",
    inbox: identities[1].email,
    sender: "Build Lab",
    time: "09:38",
    kind: "Notification",
    body: "The sample build completed and its artifacts are available.",
  },
  {
    subject: "Email address confirmed",
    inbox: identities[2].email,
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

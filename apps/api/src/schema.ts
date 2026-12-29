import type { BrowserTask, Meter, RunStatus, Phase } from "@eachid/contracts/browser";
import type { BrowserTrace } from "./failed-traces";
import { sql } from "drizzle-orm";
import {
  jsonb, integer,
  boolean,
  check,
  foreignKey,
  index,
  primaryKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const envelopeColumns = () => ({
  wrappedKey: text("wrapped_key").notNull(),
  wrapIv: text("wrap_iv").notNull(),
  ciphertext: text().notNull(),
  dataIv: text("data_iv").notNull(),
});

// Site identity is independent of workspace users and never exposed by the vault API.
export const botSigningKeys = pgTable("bot_signing_keys", {
  id: text().primaryKey(),
  ...envelopeColumns(),
  createdAt: createdAt(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey().defaultRandom(),
  automaticInbox: boolean("automatic_inbox").notNull().default(true),
  clerkUserId: text("clerk_user_id").notNull().unique(),
});

export const browserKeys = pgTable("browser_keys", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  id: uuid().notNull().unique(),
  ...envelopeColumns(),
});

export const websiteVotes = pgTable("website_votes", {
  domain: text().notNull(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, t => [
  primaryKey({ columns: [t.domain, t.workspaceId] }),
  index("website_votes_recent").on(t.workspaceId, t.createdAt),
]);

export const vaultKeys = pgTable("vault_keys", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  digest: text().notNull().unique(),
  suffix: text().notNull(),
  reveal: boolean().notNull().default(false),
  save: boolean().notNull().default(false),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}, (t) => [index("vault_keys_workspace").on(t.workspaceId)]);

// A GitHub rename must never transfer a mailbox namespace to another workspace.
export const inboxPrefixes = pgTable("inbox_prefixes", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id),
  prefix: text().notNull().unique(),
});

// A source is an owner's routing preference. Incoming headers never create one.
export const forwardingSources = pgTable("forwarding_sources", {
  workspaceId: uuid("workspace_id").notNull().references(() => inboxPrefixes.workspaceId, { onDelete: "cascade" }),
  email: text().notNull(),
  testId: uuid("test_id"),
  testStartedAt: timestamp("test_started_at", {withTimezone:true}),
  testedAt: timestamp("tested_at", {withTimezone:true}),
  provider: text().$type<"manual" | "outlook">().notNull().default("manual"),
  services: text().array().notNull().default(sql`'{}'::text[]`),
}, (t) => [unique().on(t.workspaceId, t.email)]);

export const outlookStates = pgTable("outlook_states", {
  digest: text().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => inboxPrefixes.workspaceId, { onDelete: "cascade" }),
  disconnect: text(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("outlook_states_expiry").on(t.expiresAt)]);

// A retry key stays bound to the original permanent mailbox.
export const agentAllocations = pgTable("agent_allocations", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  requestKey: uuid("request_key"),
  requestedName: text("requested_name").notNull(),
  requestedIcon: text("requested_icon"),
  requestedColor: text("requested_color").notNull().default("lime"),
}, (t) => [unique().on(t.workspaceId, t.requestKey)]);

export const agentClients = pgTable(
  "agent_clients",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    secretDigest: text("secret_digest").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("agent_clients_created_at").on(t.createdAt)],
);

export const agentTokens = pgTable(
  "agent_tokens",
  {
    digest: text().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => agentClients.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("agent_tokens_client_expiry").on(t.clientId, t.expiresAt)],
);

export const domains = pgTable(
  "domains",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text().notNull(),
    challenge: text().notNull(),
    routeKey: text("route_key").notNull().unique().default(sql`left(md5(gen_random_uuid()::text), 16)`),
    nextCheckAt: timestamp("next_check_at", { withTimezone:true }).notNull().default(sql`now() + interval '1 minute'`),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone:true }),
    checkFailures: integer("check_failures").notNull().default(0),
    firstVerifiedAt: timestamp("first_verified_at", { withTimezone:true }),
    disconnectedAt: timestamp("disconnected_at", { withTimezone:true }),
    routingVerifiedAt: timestamp("routing_verified_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("domains_monitor").on(t.nextCheckAt).where(sql`${t.disconnectedAt} is null`),
    unique().on(t.workspaceId, t.name),
    unique().on(t.workspaceId, t.id),
    uniqueIndex("domains_verified_name")
      .on(t.name)
      .where(sql`${t.verifiedAt} is not null`),
  ],
);

export const identities = pgTable(
  "identities",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    domainId: uuid("domain_id"),
    isForwarding: boolean("is_forwarding").notNull().default(false),
    email: text().notNull(),
    name: text().notNull(),
    agent: text().notNull(),
    icon: text().notNull().default("bot"),
    color: text().notNull().default("lime"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.domainId],
      foreignColumns: [domains.workspaceId, domains.id],
    }),
    unique().on(t.domainId, t.email),
    unique().on(t.workspaceId, t.id),
    index("identities_directory").on(t.workspaceId, t.name, t.id),
    index("identities_email").on(t.email),
    uniqueIndex("identities_one_forward").on(t.workspaceId).where(sql`${t.isForwarding}`),
    uniqueIndex("identities_managed_email").on(t.email).where(sql`${t.domainId} is null`),
    check("identities_managed_address", sql`${t.domainId} is not null or ${t.email} = 'agent+' || ${t.id}::text || '@inbox.eachid.dev' or ${t.email} ~ '^[a-z0-9_-]+[.][a-z0-9._-]+@eachid[.]email$'`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid().primaryKey(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    deliveryId: text("delivery_id").notNull(),
    ingestedAt: timestamp("ingested_at",{withTimezone:true}).defaultNow().notNull(),
    sender: text().notNull(),
    fromAddress: text("from_address"),
    senderName: text("sender_name"),
    originalRecipient: text("original_recipient"),
    isSpam: boolean("is_spam"),
    rich: boolean().notNull().default(false),
    subject: text().notNull(),
    readAt: timestamp("read_at", { withTimezone:true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    truncated: boolean().notNull(),
    ...envelopeColumns(),
  },
  (t) => [
    unique().on(t.identityId, t.deliveryId),
    index("messages_unread").on(t.receivedAt, t.id).where(sql`${t.readAt} is null`),
    index("messages_mailbox_time").on(t.identityId, t.receivedAt, t.id),
    index("messages_time").on(t.receivedAt, t.id),
    index("messages_arrival").on(t.identityId,t.ingestedAt),
    index("messages_received_at").on(t.receivedAt),
  ],
);

export const vaultEntries = pgTable(
  "vault_entries",
  {
    id: uuid().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    label: text().notNull(),
    identityId: uuid("identity_id"),
    revision: integer().default(1).notNull(),
    serviceKey: text("service_key"),
    slot: text().notNull().default(""),
    ...envelopeColumns(),
    createdAt: createdAt(),
  },
  (t) => [
    index("vault_directory").on(t.workspaceId,t.createdAt,t.id),
    index("vault_workspace").on(t.workspaceId),
    // Existing standalone secrets have no mailbox or service.
    check("vault_account_pair", sql`(${t.identityId} is null) = (${t.serviceKey} is null)`),
    foreignKey({
      columns: [t.workspaceId, t.identityId],
      foreignColumns: [identities.workspaceId, identities.id],
    }),
    unique("vault_mailbox_service").on(t.workspaceId, t.identityId, t.serviceKey, t.slot),
  ],
);


// Keep registration metadata independent of the encrypted login lifecycle.
export const inventory = pgTable("account_inventory", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull(),
  identityId: uuid("identity_id").notNull(),
  serviceKey: text("service_key").notNull(),
  slot: text().notNull().default(""),
  loginEmail: text("login_email"),
  accountLabel: text("account_label"),
  service: text().notNull(),
  username: text(),
  method: text().notNull(),
  status: text().notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  foreignKey({ name:"inventory_mailbox_fk", columns: [t.workspaceId,t.identityId], foreignColumns: [identities.workspaceId,identities.id] }).onDelete("cascade"),
  unique("inventory_service").on(t.workspaceId,t.identityId,t.serviceKey,t.slot),
  index("inventory_recent").on(t.workspaceId,t.updatedAt,t.id),
  check("inventory_status", sql`${t.status} in ('pending','active','suspended','closed')`),
  check("inventory_method", sql`${t.method} in ('password','passwordless','sso','unknown')`),
]);

export const inboxBatches = pgTable(
  "inbox_batches",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    key: uuid().notNull(),
    request: text().notNull(),
    results: jsonb().$type<{ id?: string; error?: string }[]>().notNull(),
  },
  (t) => [unique().on(t.workspaceId, t.key)],
);

const date = (name: string) => timestamp(name, { withTimezone: true });
export const browserJobs = pgTable(
  "browser_jobs",
  {
    browserKeyId: uuid("browser_key_id"),
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    requestKey: uuid("request_key").notNull(),
    identityId: uuid("identity_id").notNull(),
    email: text().notNull(),
    mode: text().$type<"local" | "cloud">().notNull(),
    task: text().$type<BrowserTask>().notNull(),
    target: text().notNull(),
    status: text().$type<RunStatus>().notNull(),
    phase: text().$type<Phase>().notNull(),
    reason: text(),
    retries: integer().notNull().default(0),
    createdAt: createdAt(),
    queuedAt: date("queued_at"),
    startedAt: date("started_at"),
    endedAt: date("ended_at"),
    phaseAt: date("phase_at"),
    timings: jsonb()
      .$type<Partial<Record<Phase, number>>>()
      .notNull()
      .default({}),
    meter: jsonb().$type<Meter & {
      websiteTaskVersion?: 1;
      source?: "MCP" | "API";
      trace?: BrowserTrace;
    }>().notNull(),
    lease: uuid(),
    leaseUntil: date("lease_until"),
    grantHash: text("grant_hash"),
    expiresAt: date("expires_at"),
    passwordHash: text("password_hash"),
    codeHash: text("code_hash"),
    codeUntil: date("code_until"),
    vaultId: uuid("vault_id"),
    accountId: uuid("account_id"),
    accountLabel: text("account_label"),
    sessions: jsonb().$type<string[]>().notNull().default([]),
  },
  (t) => [
    unique().on(t.workspaceId, t.requestKey),
    index("browser_queue").on(t.status, t.createdAt),
    index("browser_cloud_waiting").on(t.workspaceId, t.queuedAt, t.id)
      .where(sql`${t.mode} = 'cloud' and ${t.status} = 'queued'`),
    index("browser_cloud_slots").on(t.leaseUntil)
      .where(sql`${t.mode} = 'cloud' and ${t.leaseUntil} is not null`),
    index("browser_history").on(t.workspaceId, t.createdAt),
    index("browser_verified_signups").on(t.vaultId)
      .where(sql`${t.mode} = 'cloud' and ${t.task} = 'signup' and ${t.status} = 'success' and ${t.phase} = 'complete' and ${t.vaultId} is not null`),
  ],
);

export const passwordChanges = pgTable("password_changes", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  identityId: uuid("identity_id").notNull().references(() => identities.id),
  vaultId: uuid("vault_id").notNull().references(() => vaultEntries.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  revision: integer().notNull(),
  requestKey: uuid("request_key").notNull(),
  reason: text().notNull(),
  status: text().notNull().default("pending"),
  createdAt: createdAt(),
  expiresAt: date("expires_at").notNull(),
}, t => [unique().on(t.workspaceId,t.requestKey)]);

export const activities = pgTable("activities", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete:"cascade" }),
  identityId: uuid("identity_id"),
  action: text().notNull(),
  clientId: text("client_id"),
  success: boolean().notNull(),
  createdAt: createdAt(),
}, t => [index("activities_recent").on(t.workspaceId,t.createdAt,t.id)]);

export const webhooks = pgTable("webhooks", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete:"cascade" }),
  identityId: uuid("identity_id"),
  host: text().notNull(),
  ...envelopeColumns(),
  createdAt: createdAt(),
}, t => [index("webhooks_workspace").on(t.workspaceId)]);

export const deliveries = pgTable("webhook_deliveries", {
  id: uuid().primaryKey().defaultRandom(),
  webhookId: uuid("webhook_id").notNull().references(() => webhooks.id, { onDelete:"cascade" }),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete:"cascade" }),
  attempts: integer().default(0).notNull(),
  nextAt: date("next_at").defaultNow(),
  delivered: boolean().default(false).notNull(),
  createdAt: createdAt(),
}, t => [unique().on(t.webhookId,t.messageId),index("webhook_due").on(t.nextAt)]);

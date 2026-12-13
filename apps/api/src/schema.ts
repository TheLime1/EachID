import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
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
  clerkOrganizationId: text("clerk_organization_id").unique(),
  clerkUserId: text("clerk_user_id").unique(),
}, (t) => [
  check("workspaces_one_owner", sql`num_nonnulls(${t.clerkUserId}, ${t.clerkOrganizationId}) = 1`),
]);

// A GitHub rename must never transfer a mailbox namespace to another workspace.
export const inboxPrefixes = pgTable("inbox_prefixes", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id),
  prefix: text().notNull().unique(),
});

// Allocations survive inbox deletion so an old address can never belong to a new inbox.
export const agentAllocations = pgTable("agent_allocations", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  requestKey: uuid("request_key"),
  requestedName: text("requested_name").notNull(),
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
    routingVerifiedAt: timestamp("routing_verified_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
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
    email: text().notNull(),
    name: text().notNull(),
    agent: text().notNull(),
    color: text().notNull().default("lime"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.domainId],
      foreignColumns: [domains.workspaceId, domains.id],
    }),
    unique().on(t.domainId, t.email),
    unique().on(t.workspaceId, t.id),
    index("identities_email").on(t.email),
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
    sender: text().notNull(),
    fromAddress: text("from_address"),
    senderName: text("sender_name"),
    rich: boolean().notNull().default(false),
    subject: text().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    truncated: boolean().notNull(),
    ...envelopeColumns(),
  },
  (t) => [
    unique().on(t.identityId, t.deliveryId),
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
    serviceKey: text("service_key"),
    ...envelopeColumns(),
    createdAt: createdAt(),
  },
  (t) => [
    index("vault_workspace").on(t.workspaceId),
    // Existing standalone secrets have no mailbox or service.
    check("vault_account_pair", sql`(${t.identityId} is null) = (${t.serviceKey} is null)`),
    foreignKey({
      columns: [t.workspaceId, t.identityId],
      foreignColumns: [identities.workspaceId, identities.id],
    }),
    unique("vault_mailbox_service").on(t.workspaceId, t.identityId, t.serviceKey),
  ],
);

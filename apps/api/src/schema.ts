import { sql } from "drizzle-orm";
import {
  boolean,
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

export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey().defaultRandom(),
  clerkOrganizationId: text("clerk_organization_id").notNull().unique(),
});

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
    domainId: uuid("domain_id").notNull(),
    email: text().notNull(),
    name: text().notNull(),
    agent: text().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.domainId],
      foreignColumns: [domains.workspaceId, domains.id],
    }),
    unique().on(t.domainId, t.email),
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
    ...envelopeColumns(),
    createdAt: createdAt(),
  },
  (t) => [index("vault_workspace").on(t.workspaceId)],
);

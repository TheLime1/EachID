import { z } from "zod";
import { and, eq, or, sql } from "drizzle-orm";
import { identities, inventory, vaultEntries } from "./schema";

export const mailboxSelector = z
  .union([z.uuid(), z.email().max(254)])
  .transform((value) => value.toLowerCase());
export const mailboxFilter = (value?: string) =>
  !value
    ? undefined
    : value.includes("@")
      ? eq(identities.email, value)
      : eq(identities.id, value);

export const identityView = {
  isForwarding: identities.isForwarding,
  id: identities.id,
  name: identities.name,
  email: identities.email,
  agent: identities.agent,
  color: identities.color,
  icon: identities.icon,
  domain: sql<string>`split_part(${identities.email}, '@', 2)`,
};
export const matches = (term: string | undefined, columns: unknown[]) =>
  term
    ? or(
        ...columns.map(
          (column) => sql`strpos(lower(${column}), lower(${term})) > 0`,
        ),
      )
    : undefined;

export const accountLink = and(
  eq(vaultEntries.workspaceId, inventory.workspaceId),
  eq(vaultEntries.identityId, inventory.identityId),
  eq(vaultEntries.serviceKey, inventory.serviceKey),
  eq(vaultEntries.slot, inventory.slot),
);

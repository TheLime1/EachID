import { pgTable, text, uuid, unique } from "drizzle-orm/pg-core";
export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey(),
  clerkOrganizationId: text().notNull().unique(),
});
export const inboxes = pgTable(
  "inboxes",
  {
    id: uuid().primaryKey(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    address: text().notNull(),
  },
  (t) => [unique().on(t.workspaceId, t.address)],
);

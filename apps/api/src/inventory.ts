import { and, desc, eq, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  accountService,
  inventoryDetails,
  inventoryInput,
} from "@eachid/contracts";
import {
  identities as inbox,
  inventory as records,
  vaultEntries as vault,
} from "./schema";
import type { AppEnv, Database } from "./types";

const filters = inventoryDetails.partial().extend({
  inbox: z.uuid().optional(),
  service: inventoryInput.shape.service.optional(),
  q: z.string().trim().max(254).default(""),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(25),
});
const columns = {
  id: records.id,
  identityId: records.identityId,
  service: records.service,
  username: records.username,
  status: records.status,
  method: records.method,
  createdAt: records.createdAt,
  updatedAt: records.updatedAt,
};
const mailbox = {
  email: inbox.email,
  name: inbox.name,
  isForwarding: inbox.isForwarding,
};
const username = z.string().trim().min(1).max(254).nullish();
const credential = and(
  eq(vault.workspaceId, records.workspaceId),
  eq(vault.identityId, records.identityId),
  eq(vault.serviceKey, records.serviceKey),
);
const linked = and(
  eq(inbox.workspaceId, records.workspaceId),
  eq(inbox.id, records.identityId),
);
const missing = { error: "Account not found" };

export function inventoryRoutes(db: Database) {
  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    if (!c.get("isAdmin"))
      return c.json({ error: "Administrator required" }, 403);
    await next();
  });
  api.get("/", async (c) => {
    const parsed = filters.safeParse(c.req.query());
    if (!parsed.success)
      return c.json({ error: "Invalid account filters" }, 400);
    const { inbox: id, service, status, method, page, size, q } = parsed.data;
    const normalized = service && accountService(service);
    if (service && !normalized)
      return c.json({ error: "Invalid service name or website" }, 400);
    if (id) c.set("activityIds", [id]);
    const where = and(
      eq(records.workspaceId, c.get("workspaceId")),
      id ? eq(records.identityId, id) : undefined,
      normalized ? eq(records.serviceKey, normalized.key) : undefined,
      status ? eq(records.status, status) : undefined,
      method ? eq(records.method, method) : undefined,
      q
        ? or(
            ...[records.service, inbox.name, inbox.email].map(
              (col) => sql`strpos(lower(${col}),lower(${q})) > 0`,
            ),
          )
        : undefined,
    );
    const [items, [counts]] = await Promise.all([
      db
        .select({
          ...columns,
          ...mailbox,
          vaultId: vault.id,
          revision: vault.revision,
          hasPassword: sql<boolean>`${vault.id} is not null`,
        })
        .from(records)
        .innerJoin(inbox, linked)
        .leftJoin(vault, credential)
        .where(where)
        .orderBy(desc(records.updatedAt), desc(records.id))
        .limit(size)
        .offset((page - 1) * size),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(records)
        .innerJoin(inbox, linked)
        .leftJoin(vault, credential)
        .where(where),
    ]);
    return c.json({ items, total: counts.total });
  });
  api.post("/", async (c) => {
    const parsed = inventoryInput
      .extend({ username })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "Invalid account entry" }, 400);
    const workspaceId = c.get("workspaceId");
    const { identityId, status, method } = parsed.data;
    const service = accountService(parsed.data.service);
    if (!service)
      return c.json({ error: "Invalid service name or website" }, 400);
    const [target] = await db
      .select(mailbox)
      .from(inbox)
      .where(and(eq(inbox.workspaceId, workspaceId), eq(inbox.id, identityId)));
    if (!target) return c.json({ error: "Identity not found" }, 404);
    c.set("activityIds", [identityId]);
    const [entry] = await db
      .insert(records)
      .values({
        workspaceId,
        identityId,
        status,
        method,
        username: parsed.data.username,
        serviceKey: service.key,
        service: service.label,
      })
      .onConflictDoNothing()
      .returning(columns);
    if (!entry)
      return c.json({ error: "This account is already in Vault" }, 409);
    return c.json(
      {
        ...entry,
        ...target,
        vaultId: null,
        revision: null,
        hasPassword: false,
      },
      201,
    );
  });
  api.patch("/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const parsed = inventoryDetails
      .extend({ username })
      .safeParse(await c.req.json().catch(() => null));
    if (!id.success || !parsed.success)
      return c.json({ error: "Invalid account update" }, 400);
    const entry = await db.transaction(async (tx) => {
      const where = and(
        eq(records.workspaceId, c.get("workspaceId")),
        eq(records.id, id.data),
      );
      const [updated] = await tx
        .update(records)
        .set({ ...parsed.data, updatedAt: sql`now()` })
        .where(where)
        .returning({ id: records.id });
      if (!updated) return;
      const [row] = await tx
        .select({
          ...columns,
          ...mailbox,
          vaultId: vault.id,
          revision: vault.revision,
          hasPassword: sql<boolean>`${vault.id} is not null`,
        })
        .from(records)
        .innerJoin(inbox, linked)
        .leftJoin(vault, credential)
        .where(where);
      return row;
    });
    if (!entry) return c.json(missing, 404);
    c.set("activityIds", [entry.identityId]);
    return c.json(entry);
  });
  api.delete("/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json(missing, 404);
    const where = and(
      eq(records.workspaceId, c.get("workspaceId")),
      eq(records.id, id.data),
    );
    const row = await db.transaction(async (tx) => {
      // The Vault trigger also locks this row, serializing concurrent saves.
      const [locked] = await tx
        .select({ identityId: records.identityId })
        .from(records)
        .where(where)
        .for("update");
      if (!locked) return;
      const [match] = await tx
        .select({ hasPassword: sql<boolean>`${vault.id} is not null` })
        .from(records)
        .innerJoin(inbox, linked)
        .leftJoin(vault, credential)
        .where(where);
      if (!match.hasPassword) await tx.delete(records).where(where);
      return { ...match, ...locked };
    });
    if (!row) return c.json(missing, 404);
    c.set("activityIds", [row.identityId]);
    if (row.hasPassword)
      return c.json(
        { error: "A saved Vault login is linked to this account" },
        409,
      );
    return c.json({ id: id.data });
  });
  return api;
}

import {
  accountLink as credential,
  matches,
  mailboxSelector,
  mailboxFilter,
} from "./directory";
import { readJson } from "./request";
import { and, desc, eq, sql } from "drizzle-orm";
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
  inbox: mailboxSelector.optional(),
  id: z.uuid().optional(),
  vaultId: z.uuid().optional(),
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
    const {
      inbox: mailboxKey,
      service,
      status,
      method,
      page,
      size,
      q,
      id,
      vaultId,
    } = parsed.data;
    const normalized = service && accountService(service);
    if (service && !normalized)
      return c.json({ error: "Invalid service name or website" }, 400);
    const where = and(
      eq(records.workspaceId, c.get("workspaceId")),
      mailboxFilter(mailboxKey),
      id ? eq(records.id, id) : undefined,
      vaultId ? eq(vault.id, vaultId) : undefined,
      normalized ? eq(records.serviceKey, normalized.key) : undefined,
      status ? eq(records.status, status) : undefined,
      method ? eq(records.method, method) : undefined,
      matches(q, [records.service, inbox.name, inbox.email]),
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
    if (items.length)
      c.set("activityIds", [...new Set(items.map((row) => row.identityId))]);
    return c.json({ items, total: counts.total });
  });
  api.post("/", async (c) => {
    const data = await readJson(c.req.raw, inventoryInput.extend({ username }));
    const workspaceId = c.get("workspaceId");
    const { identityId, status, method } = data;
    const service = accountService(data.service);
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
        username: data.username,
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
    const data = await readJson(
      c.req.raw,
      inventoryDetails.extend({ username }),
    );
    if (!id.success) return c.json({ error: "Invalid account update" }, 400);
    const entry = await db.transaction(async (tx) => {
      const where = and(
        eq(records.workspaceId, c.get("workspaceId")),
        eq(records.id, id.data),
      );
      const [updated] = await tx
        .update(records)
        .set({ ...data, updatedAt: sql`now()` })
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

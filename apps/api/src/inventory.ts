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
  browserJobs as jobs,
  identities as inbox,
  inventory as records,
  vaultEntries as vault,
} from "./schema";
import type { AppEnv, Database } from "./types";

const filters = inventoryDetails.partial().extend({
  inbox: mailboxSelector.optional(),
  id: z.uuid().optional(),
  vaultId: z.uuid().optional(),
  loginEmail: inventoryInput.shape.loginEmail,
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
  loginEmail: records.loginEmail,
  accountLabel: records.accountLabel,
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
      loginEmail,
    } = parsed.data;
    const normalized = service && accountService(service);
    if (service && !normalized)
      return c.json({ error: "Invalid service name or website" }, 400);
    const where = and(
      eq(records.workspaceId, c.get("workspaceId")),
      mailboxFilter(mailboxKey),
      id ? eq(records.id, id) : undefined,
      vaultId ? eq(vault.id, vaultId) : undefined,
      loginEmail ? eq(records.loginEmail, loginEmail) : undefined,
      normalized ? eq(records.serviceKey, normalized.key) : undefined,
      status ? eq(records.status, status) : undefined,
      method ? eq(records.method, method) : undefined,
      matches(q, [
        records.service,
        inbox.name,
        inbox.email,
        records.loginEmail,
        records.accountLabel,
      ]),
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
    return db.transaction(async (tx) => {
      const [target] = await tx
        .select(mailbox)
        .from(inbox)
        .where(
          and(eq(inbox.workspaceId, workspaceId), eq(inbox.id, identityId)),
        )
        .for("update");
      if (!target) return c.json({ error: "Identity not found" }, 404);
      c.set("activityIds", [identityId]);
      if (!target.isForwarding && (data.loginEmail || data.accountLabel))
        return c.json(
          { error: "Original email and account label require Forward" },
          422,
        );
      let slot = "";
      if (target.isForwarding) {
        const siblings = await tx
          .select({ label: records.accountLabel })
          .from(records)
          .where(
            and(
              eq(records.workspaceId, workspaceId),
              eq(records.identityId, identityId),
              eq(records.serviceKey, service.key),
            ),
          );
        if (siblings.length) {
          if (
            !data.accountLabel ||
            siblings.some(
              (s) =>
                s.label?.toLowerCase() === data.accountLabel?.toLowerCase(),
            )
          )
            return c.json(
              { error: "Choose a different Forward account label" },
              409,
            );
          slot = crypto.randomUUID();
        }
      }
      const [entry] = await tx
        .insert(records)
        .values({
          workspaceId,
          identityId,
          status,
          method,
          slot,
          loginEmail:
            data.loginEmail ??
            (target.isForwarding &&
            data.username &&
            z.email().safeParse(data.username).success
              ? data.username.toLowerCase()
              : null),
          accountLabel: data.accountLabel,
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
  });
  api.patch("/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const data = await readJson(
      c.req.raw,
      inventoryDetails.extend({
        username,
        loginEmail: inventoryInput.shape.loginEmail,
        accountLabel: inventoryInput.shape.accountLabel,
      }),
    );
    if (!id.success) return c.json({ error: "Invalid account update" }, 400);
    const entry = await db.transaction(async (tx) => {
      const where = and(
        eq(records.workspaceId, c.get("workspaceId")),
        eq(records.id, id.data),
      );
      const [current] = await tx
        .select({
          forward: inbox.isForwarding,
          identityId: records.identityId,
          key: records.serviceKey,
          vaultId: vault.id,
        })
        .from(records)
        .innerJoin(inbox, linked)
        .leftJoin(vault, credential)
        .where(where)
        .for("update", { of: records });
      if (!current) return;
      if (
        (!current.forward && (data.loginEmail || data.accountLabel)) ||
        (current.vaultId && data.username !== undefined)
      )
        return { error: "Invalid account update" };
      if (data.accountLabel) {
        const [duplicate] = await tx
          .select({ id: records.id })
          .from(records)
          .where(
            and(
              eq(records.workspaceId, c.get("workspaceId")),
              eq(records.identityId, current.identityId),
              eq(records.serviceKey, current.key),
              sql`${records.id} <> ${id.data}`,
              sql`lower(${records.accountLabel}) = lower(${data.accountLabel})`,
            ),
          );
        if (duplicate)
          return { error: "Choose a different Forward account label" };
      }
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
    if ("error" in entry) return c.json(entry, 409);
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
        .select({ identityId: records.identityId, status: records.status,
          serviceKey: records.serviceKey, slot: records.slot })
        .from(records)
        .where(where)
        .for("update");
      if (!locked) return;
      if (c.req.query("status") === "pending" && locked.status !== "pending")
        return { error: "This account is no longer pending. Refresh Vault before removing it." };
      // A Cloud signup reserves a pending row before submitting credentials.
      // Keep the reservation through verification, including for Forward slots.
      const running = await tx.select({ id: jobs.id, target: jobs.target }).from(jobs)
        .where(and(eq(jobs.workspaceId, c.get("workspaceId")), eq(jobs.identityId, locked.identityId),
          eq(jobs.mode, "cloud"), eq(jobs.task, "signup"), eq(jobs.status, "running")));
      if (running.some(job => locked.slot ? job.id === locked.slot : accountService(job.target)?.key === locked.serviceKey))
        return { error: "Signup is still running. Wait for it to finish before removing this account." };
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
    if ("error" in row) return c.json(row, 409);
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

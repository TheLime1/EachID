import { reverificationError } from "@clerk/backend/internal";
import {
  accountInput,
  accountService,
  inventoryStatus,
} from "@eachid/contracts";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { encryptValue } from "./crypto";
import {
  accountLink,
  identityView,
  matches,
  mailboxSelector,
  mailboxFilter,
} from "./directory";
import { idParam, readJson } from "./request";
import { identities, inventory, vaultEntries } from "./schema";
import type { AppEnv, Database } from "./types";
import { exportVault, openEntry } from "./vault-export";

type Env = AppEnv & {
  Bindings: { session?: { recentlyVerified?: boolean }; mcp?: boolean; vaultReveal?: boolean };
};
const mailboxLink = and(
  eq(identities.id, vaultEntries.identityId),
  eq(identities.workspaceId, vaultEntries.workspaceId),
);
const uuid = z.uuid().toLowerCase();
const scope = {
  service: accountInput.shape.service.optional(),
  inbox: mailboxSelector.optional(),
};
const listing = z.strictObject({
  ...scope,
  accountId: uuid.optional(),
  id: uuid.optional(),
  standalone: z.literal("1").optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  size: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(254).optional(),
});
const maxBatch = 100;
const ids = z
  .array(uuid)
  .min(1)
  .max(maxBatch)
  .refine((values) => new Set(values).size === values.length);
const reveal = z
  .strictObject({
    ...scope,
    confirmPlaintext: z.literal(true),
    credentialIds: ids.optional(),
    accountIds: ids.optional(),
    after: uuid.optional(),
    size: z.number().int().min(1).max(maxBatch).optional(),
  })
  .refine(({ service, inbox, credentialIds, accountIds, after, size }) => {
    if (credentialIds || accountIds)
      return !(credentialIds && accountIds) && !after && !size;
    return !!(service || inbox);
  });

function selection(
  workspaceId: string,
  { service, inbox }: { service?: string; inbox?: string },
) {
  const key = service && accountService(service)?.key;
  if (service && !key)
    throw new HTTPException(400, {
      message: "Invalid service name or website",
    });
  return and(
    eq(vaultEntries.workspaceId, workspaceId),
    key ? eq(vaultEntries.serviceKey, key) : undefined,
    mailboxFilter(inbox),
  );
}
const vaultMetadata = {
  id: vaultEntries.id,
  revision: vaultEntries.revision,
  label: vaultEntries.label,
  identityId: vaultEntries.identityId,
  createdAt: vaultEntries.createdAt,
};

export function vaultRoutes(db: Database, kek: CryptoKey) {
  const api = new Hono<Env>();
  api.use("*", async (c, next) => {
    if (!c.get("isAdmin") && c.env.vaultReveal === undefined)
      return c.json({ error: "Workspace administrator required" }, 403);
    c.header("Cache-Control", "private, no-store");
    await next();
  });

  api.get("/", async (c) => {
    const raw = c.req.queries();
    const parsed = listing.safeParse(c.req.query());
    if (!parsed.success || Object.values(raw).some((v) => v.length !== 1))
      return c.json({ error: "Invalid Vault filters" }, 400);
    const { page, size, standalone, id, accountId, q } = parsed.data;
    const where = and(
      selection(c.get("workspaceId"), parsed.data),
      standalone ? isNull(vaultEntries.identityId) : undefined,
      id ? eq(vaultEntries.id, id) : undefined,
      accountId ? eq(inventory.id, accountId) : undefined,
      matches(q, [
        vaultEntries.label,
        identities.email,
        identities.name,
        identities.agent,
      ]),
    );
    const fields = { ...vaultMetadata, accountId: inventory.id };
    // Keep the original array shape for existing clients that omit pagination.
    if (!page && !raw.size)
      return c.json(
        await db
          .select(fields)
          .from(vaultEntries)
          .leftJoin(identities, mailboxLink)
          .leftJoin(inventory, accountLink)
          .where(where)
          .orderBy(vaultEntries.createdAt, vaultEntries.id),
      );
    const [items, [counts]] = await Promise.all([
      db
        .select({ ...fields, mailbox: identityView })
        .from(vaultEntries)
        .leftJoin(identities, mailboxLink)
        .leftJoin(inventory, accountLink)
        .where(where)
        .orderBy(desc(vaultEntries.createdAt), desc(vaultEntries.id))
        .limit(size)
        .offset(((page ?? 1) - 1) * size),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(vaultEntries)
        .leftJoin(identities, mailboxLink)
        .leftJoin(inventory, accountLink)
        .where(where),
    ]);
    return c.json({ items, ...counts });
  });

  api.post("/reveal", async (c) => {
    if (c.env.mcp)
      return c.json({ error: "Workspace administrator session required" }, 403);
    const filters = await readJson(c.req.raw, reveal);
    if (!c.env.vaultReveal && !c.env.session?.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const { credentialIds, accountIds, after, size = maxBatch } = filters;
    const requested = credentialIds ?? accountIds;
    // Both joins include the workspace. Standalone secrets and passwordless accounts never match.
    const rows = await db
      .select({
        entry: vaultEntries,
        accountId: inventory.id,
        identityId: identities.id,
        email: identities.email,
      })
      .from(vaultEntries)
      .innerJoin(identities, mailboxLink)
      .innerJoin(inventory, accountLink)
      .where(
        and(
          selection(c.get("workspaceId"), filters),
          credentialIds ? inArray(vaultEntries.id, credentialIds) : undefined,
          accountIds ? inArray(inventory.id, accountIds) : undefined,
          after ? gt(vaultEntries.id, after) : undefined,
        ),
      )
      .orderBy(vaultEntries.id)
      .limit(size + 1);
    if (requested) {
      // An exact handoff is all-or-nothing, including when a login was deleted.
      if (rows.length !== requested.length)
        return c.json({ error: "One or more logins unavailable" }, 404);
      const order = new Map(requested.map((id, index) => [id, index]));
      const rank = (row: (typeof rows)[number]) =>
        order.get(accountIds ? row.accountId : row.entry.id)!;
      rows.sort((a, b) => rank(a) - rank(b));
    }
    const batch = rows.slice(0, size);
    const items = await Promise.all(
      batch.map(async ({ entry, accountId, identityId, email }) => {
        const { username, password } = await openEntry(kek, entry);
        return {
          id: entry.id,
          accountId,
          identityId,
          email,
          service: entry.label,
          username,
          password,
        };
      }),
    );
    c.set("activityIds", [...new Set(items.map((item) => item.identityId))]);
    return c.json({
      items,
      nextCursor: rows.length > size ? batch[size - 1].entry.id : null,
    });
  });

  api.post("/", async (c) => {
    const data = await readJson(
      c.req.raw,
      accountInput.extend({ status: inventoryStatus.optional() }),
    );
    const service = accountService(data.service);
    if (!service)
      return c.json({ error: "Invalid service name or website" }, 400);
    const id = crypto.randomUUID();
    const workspaceId = c.get("workspaceId");
    const record = await db.transaction(async (tx) => {
      const [mailbox] = await tx
        .select({
          id: identities.id,
          email: identities.email,
          isForwarding: identities.isForwarding,
        })
        .from(identities)
        .where(
          and(
            eq(identities.workspaceId, workspaceId),
            eq(identities.id, data.identityId),
          ),
        )
        .for("share");
      if (!mailbox)
        throw new HTTPException(404, { message: "Identity not found" });
      if (mailbox.isForwarding && !data.username)
        throw new HTTPException(422, {
          message: "Provide the original login for the Forward inbox",
        });
      const value = JSON.stringify({
        username: data.username || mailbox.email,
        password: data.password,
        identityId: mailbox.id,
        service: service.key,
      });
      const envelope = await encryptValue(kek, workspaceId, id, value, "vault");
      const [saved] = await tx
        .insert(vaultEntries)
        .values({
          id,
          workspaceId,
          label: service.label,
          identityId: mailbox.id,
          serviceKey: service.key,
          ...envelope,
        })
        .onConflictDoNothing({
          target: [
            vaultEntries.workspaceId,
            vaultEntries.identityId,
            vaultEntries.serviceKey,
          ],
        })
        .returning(vaultMetadata);
      if (saved) {
        // Only the forwarded delivery address may double as routing metadata.
        // Keep ordinary credentials exclusively in the encrypted record.
        const login =
          mailbox.isForwarding &&
          data.username &&
          z.email().safeParse(data.username).success
            ? data.username.toLowerCase()
            : null;
        const [account] = await tx
          .update(inventory)
          .set({
            username: login,
            method: "password",
            status: data.status,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(inventory.workspaceId, workspaceId),
              eq(inventory.identityId, mailbox.id),
              eq(inventory.serviceKey, service.key),
            ),
          )
          .returning({ accountId: inventory.id });
        if (!account) throw new Error("Missing linked account");
        return { ...saved, ...account };
      }
    });
    if (!record)
      return c.json(
        { error: "This mailbox already has an account for this service" },
        409,
      );
    c.set("activityIds", [data.identityId]);
    c.header("Location", "/v1/vault/" + record.id);
    return c.json(record, 201);
  });
  api.post("/export", async (c) => {
    if (c.env.mcp)
      return c.json({ error: "Workspace administrator session required" }, 403);
    const { format } = await readJson(
      c.req.raw,
      z.strictObject({
        format: z.enum(["csv", "txt"]),
        confirmPlaintext: z.literal(true),
      }),
    );
    if (!c.env.session?.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const file = await exportVault(db, kek, c.get("workspaceId"), format);
    if (!file) return c.body(null, 204);
    c.header("Content-Type", file.type);
    c.header(
      "Content-Disposition",
      `attachment; filename="eachid-vault.${format}"`,
    );
    return c.body(file.stream());
  });
  api.get("/:id", async (c) => {
    if (c.env.mcp)
      return c.json({ error: "Workspace administrator session required" }, 403);
    const [row] = await db
      .select()
      .from(vaultEntries)
      .where(
        and(
          eq(vaultEntries.workspaceId, c.get("workspaceId")),
          eq(vaultEntries.id, idParam(c.req.param("id"))),
        ),
      );
    if (!row) return c.json({ error: "Entry not found" }, 404);
    if (row.identityId) c.set("activityIds", [row.identityId]);
    return c.json(await openEntry(kek, row));
  });
  api.delete("/:id", async (c) => {
    const [row] = await db
      .delete(vaultEntries)
      .where(
        and(
          eq(vaultEntries.workspaceId, c.get("workspaceId")),
          eq(vaultEntries.id, idParam(c.req.param("id"))),
        ),
      )
      .returning({ id: vaultEntries.id, identityId: vaultEntries.identityId });
    if (row?.identityId) c.set("activityIds", [row.identityId]);
    return row ? c.body(null, 204) : c.json({ error: "Entry not found" }, 404);
  });
  return api;
}

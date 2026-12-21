import { reverificationError } from "@clerk/backend/internal";
import {
  accountInput,
  accountService,
  inventoryStatus,
} from "@eachid/contracts";
import { mcpTools } from "@eachid/contracts/mcp";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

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
import {
  exportVault,
  username,
  password,
  protectCredential,
  revealCredential,
} from "./vault-export";

type Env = AppEnv & {
  Bindings: {
    session?: { recentlyVerified?: boolean };
    mcp?: boolean;
    tool?: string;
    vaultReveal?: boolean;
  };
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

export function vaultRoutes(db: Database, credentialKek: CryptoKey) {
  const api = new Hono<Env>();
  // Only the scoped MCP dispatcher supplies both bindings. Session and
  // API-token callers cannot use this route or select a different workspace.
  api.post("/mcp-login", async (c) => {
    if (!c.env.mcp || c.env.tool !== "read_saved_login") return c.notFound();
    c.header("Cache-Control", "private, no-store");
    const { service, credentialId } = await readJson(c.req.raw, mcpTools.read_saved_login.schema);
    const target = accountService(service);
    if (!target || /[:/@?#\\%]/.test(service.normalize("NFKC")))
      return c.json({ error: "Invalid service" }, 400);
    const rows = await db
      .select({ entry: vaultEntries, mailbox: identities.email, identityId: identities.id })
      .from(vaultEntries)
      .innerJoin(identities, mailboxLink)
      .innerJoin(inventory, accountLink)
      .where(and(
        eq(vaultEntries.workspaceId, c.get("workspaceId")),
        eq(vaultEntries.serviceKey, target.key),
        credentialId ? eq(vaultEntries.id, credentialId) : undefined,
      ))
      .orderBy(vaultEntries.id)
      .limit(100);
    const [match] = rows;
    if (!match || accountService(match.entry.label)?.key !== target.key)
      return c.json({ status: "No matching saved login." });
    if (rows.length > 1)
      return c.json({
        status: "Specify a credentialId for the requested account.",
        choices: rows.map(({ entry, mailbox }) => ({ credentialId: entry.id, mailbox })),
      });
    const login = await revealCredential(credentialKek, match.entry);
    if (!("password" in login)) return c.json({ status: "No matching saved login." });
    const { username, password } = login;
    c.set("activityIds", [match.identityId]);
    return c.json({ service: match.entry.label, username, password });
  });

  api.use("*", async (c, next) => {
    // All other hosted Vault calls are limited to metadata.
    const metadata = c.req.method === "GET" && c.req.path === "/v1/vault";
    if (
      (c.env.mcp && !metadata) ||
      (!c.env.session && c.env.vaultReveal === undefined)
    )
      return c.json({ error: "Signed-in user required" }, 403);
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
    const filters = await readJson(c.req.raw, reveal);
    const { credentialIds, accountIds, after, size = maxBatch } = filters;
    const requested = credentialIds ?? accountIds;
    // A single explicit ID has the same access as GET /:id. A filtered
    // search still requires fresh verification, even with a page size of 1.
    if (
      requested?.length !== 1 &&
      !c.env.vaultReveal &&
      !c.env.session?.recentlyVerified
    )
      return c.json(reverificationError("strict"), 403);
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
      batch.map(async ({ entry, accountId, email }) => ({
        ...(await revealCredential(credentialKek, entry)),
        accountId,
        email,
        service: entry.label,
      })),
    );
    c.set("activityIds", [...new Set(batch.map((item) => item.identityId))]);
    return c.json({
      items,
      nextCursor: rows.length > size ? batch[size - 1].entry.id : null,
    });
  });

  api.post("/", async (c) => {
    const data = await readJson(
      c.req.raw,
      accountInput.extend({
        username: username.optional(),
        password,
        status: inventoryStatus.optional(),
      }),
    );
    const service = accountService(data.service);
    if (!service)
      return c.json({ error: "Invalid service name or website" }, 400);
    const id = crypto.randomUUID();
    const loginName = data.username ?? data.loginEmail;
    if (!loginName)
      return c.json({ error: "Provide a username or login email" }, 400);
    const workspaceId = c.get("workspaceId");
    const record = await db.transaction(async (tx) => {
      const [mailbox] = await tx
        .select({
          id: identities.id,
          isForwarding: identities.isForwarding,
        })
        .from(identities)
        .where(
          and(
            eq(identities.workspaceId, workspaceId),
            eq(identities.id, data.identityId),
          ),
        )
        .for("update");
      if (!mailbox)
        throw new HTTPException(404, { message: "Identity not found" });
      if (!mailbox.isForwarding && (data.loginEmail || data.accountLabel))
        throw new HTTPException(422, {
          message: "Original email and account label require Forward",
        });
      // Use explicit registration IDs and distinct, public Forward labels.
      let slot = "";
      let loginEmail = data.loginEmail;
      if (mailbox.isForwarding || data.accountId) {
        const existing = await tx
          .select({ account: inventory, credential: vaultEntries.id })
          .from(inventory)
          .leftJoin(vaultEntries, accountLink)
          .where(
            and(
              eq(inventory.workspaceId, workspaceId),
              eq(inventory.identityId, mailbox.id),
              eq(inventory.serviceKey, service.key),
            ),
          )
          .for("update", { of: inventory });
        const selected = existing.find(
          (row) => row.account.id === data.accountId,
        );
        if (data.accountId && !selected)
          throw new HTTPException(404, { message: "Account not found" });
        if (selected?.credential) return;
        if (mailbox.isForwarding) {
          if (!selected && (!data.accountLabel || !loginEmail))
            throw new HTTPException(422, {
              message:
                "Choose a Forward label and original email or select an account",
            });
          if (
            selected?.account.loginEmail &&
            loginEmail &&
            selected.account.loginEmail !== loginEmail
          )
            throw new HTTPException(409, {
              message: "Check the original email for this account",
            });
          loginEmail ??= selected?.account.loginEmail ?? undefined;
          slot =
            selected?.account.slot ??
            (existing.length ? crypto.randomUUID() : "");
          if (
            existing.some(
              (row) =>
                row.account.slot !== slot &&
                data.accountLabel &&
                row.account.accountLabel?.toLowerCase() ===
                  data.accountLabel.toLowerCase(),
            )
          )
            throw new HTTPException(409, {
              message: "Choose a different Forward account label",
            });
        }
      }
      const [saved] = await tx
        .insert(vaultEntries)
        .values({
          id,
          workspaceId,
          label: service.label,
          identityId: mailbox.id,
          serviceKey: service.key,
          slot,
          ...(await protectCredential(
            credentialKek,
            {
              id,
              workspaceId,
              label: service.label,
              identityId: mailbox.id,
              revision: 1,
            },
            { username: loginName, password: data.password },
          )),
        })
        .onConflictDoNothing({
          target: [
            vaultEntries.workspaceId,
            vaultEntries.identityId,
            vaultEntries.serviceKey,
            vaultEntries.slot,
          ],
        })
        .returning(vaultMetadata);
      if (saved) {
        // Only keep the explicit routing address in metadata. The website
        // username stays in the encrypted credential, even if it is an email.
        const [account] = await tx
          .update(inventory)
          .set({
            username: null,
            loginEmail,
            accountLabel: data.accountLabel,
            method: "password",
            status: data.status,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(inventory.workspaceId, workspaceId),
              eq(inventory.identityId, mailbox.id),
              eq(inventory.serviceKey, service.key),
              eq(inventory.slot, slot),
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
    await readJson(
      c.req.raw,
      z.strictObject({
        format: z.enum(["csv", "txt"]),
        confirmPlaintext: z.literal(true),
      }),
    );
    if (!c.env.session?.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const rows = await exportVault(db, c.get("workspaceId"), credentialKek);
    return rows.length ? c.json(rows) : c.body(null, 204);
  });
  api.get("/:id", async (c) => {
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
    return c.json(await revealCredential(credentialKek, row));
  });
  api.delete("/:id", async (c) => {
    if (!c.env.session)
      return c.json({ error: "Signed-in user required" }, 403);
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

import { readJson as read, idParam as uuid } from "./request";
import { reverificationError } from "@clerk/backend/internal";
import {
  accountInput,
  accountService,
  passwordReplacement,
  passwordRequest,
} from "@eachid/contracts";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { clearSecrets } from "./browser";
import { encryptValue } from "./crypto";
import {
  browserJobs,
  identities,
  messages,
  passwordChanges,
  inventory,
  vaultEntries,
} from "./schema";
import type { AppEnv, Database } from "./types";
import { accountLink } from "./directory";
import { openEntry } from "./vault-export";

type Env = AppEnv & {
  Bindings: {
    session: { recentlyVerified?: boolean };
    mcp?: boolean;
    clientId?: string;
  };
};
type Change = typeof passwordChanges.$inferSelect;
const windowMs = 15 * 60_000;
const unavailable = () =>
  new HTTPException(404, { message: "Password request unavailable" });
const conflict = () =>
  new HTTPException(409, {
    message: "Check password request status before continuing",
  });

function state(request: Change, revision: number) {
  if (request.status === "completed" || request.status === "declined")
    return request.status;
  if (request.revision !== revision) return "superseded";
  if (request.expiresAt.getTime() <= Date.now()) return "expired";
  return request.status;
}

// Re-encrypt only the password field of an authenticated account. Queued sign-ins
// were approved for a different password and cannot inherit the replacement.
async function replace(
  tx: Database,
  kek: CryptoKey,
  workspaceId: string,
  id: string,
  revision: number,
  password: string,
) {
  const owned = and(
    eq(vaultEntries.workspaceId, workspaceId),
    eq(vaultEntries.id, id),
  );
  const [entry] = await tx
    .select()
    .from(vaultEntries)
    .where(owned)
    .for("update");
  if (!entry?.identityId)
    throw new HTTPException(404, { message: "No matching Vault login" });
  if (entry.revision !== revision) throw conflict();

  const jobs = and(
    eq(browserJobs.workspaceId, workspaceId),
    eq(browserJobs.vaultId, id),
    eq(browserJobs.task, "signin"),
  );
  const active = await tx
    .select({ status: browserJobs.status })
    .from(browserJobs)
    .where(
      and(jobs, inArray(browserJobs.status, ["queued", "running", "paused"])),
    )
    .for("update");
  if (active.some((job) => job.status !== "queued"))
    throw new HTTPException(409, {
      message:
        "A sign-in is running. Wait for it to finish or cancel it first.",
    });
  if (active.length) {
    await tx
      .update(browserJobs)
      .set({
        ...clearSecrets,
        status: "cancelled",
        reason: "Vault password changed",
        endedAt: new Date(),
      })
      .where(and(jobs, eq(browserJobs.status, "queued")));
  }
  const { username } = await openEntry(kek, entry);
  const value = JSON.stringify({
    username,
    password,
    identityId: entry.identityId,
    service: entry.serviceKey,
  });
  const envelope = await encryptValue(kek, workspaceId, id, value, "vault");
  await tx
    .update(vaultEntries)
    .set({ ...envelope, revision: revision + 1 })
    .where(owned);
  return { id, identityId: entry.identityId, revision: revision + 1 };
}

export function passwordRoutes(db: Database, kek: CryptoKey, origin: string) {
  const api = new Hono<Env>();
  api.patch("/vault/:id/password", async (c) => {
    if (c.env.mcp || !c.get("isAdmin"))
      return c.json({ error: "Workspace administrator session required" }, 403);
    if (!c.env.session.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const { revision, password } = await read(c.req.raw, passwordReplacement);
    const result = await db.transaction((tx) =>
      replace(
        tx,
        kek,
        c.get("workspaceId"),
        uuid(c.req.param("id")),
        revision,
        password,
      ),
    );
    c.set("activityIds", [result.identityId]);
    return c.json(result);
  });

  // An existing vault:save grant alone cannot overwrite a login. Bind approval
  // to one client, one saved login, its exact revision and a short time window.
  api.use("/password-changes/*", async (c, next) => {
    if (!c.get("isPersonal") || (c.env.mcp && !c.env.clientId))
      throw unavailable();
    await next();
  });

  async function load(tx: Database, c: Context<Env>, id: string, lock = false) {
    const query = tx
      .select({
        request: passwordChanges,
        service: vaultEntries.label,
        accountId: inventory.id,
        accountLabel: inventory.accountLabel,
        loginEmail: inventory.loginEmail,
        forwarded: identities.isForwarding,
        revision: vaultEntries.revision,
        mailbox: identities.email,
      })
      .from(passwordChanges)
      .innerJoin(
        vaultEntries,
        and(
          eq(vaultEntries.id, passwordChanges.vaultId),
          eq(vaultEntries.identityId, passwordChanges.identityId),
          eq(vaultEntries.workspaceId, passwordChanges.workspaceId),
        ),
      )
      .innerJoin(inventory, accountLink)
      .innerJoin(
        identities,
        and(
          eq(identities.id, passwordChanges.identityId),
          eq(identities.workspaceId, passwordChanges.workspaceId),
        ),
      )
      .where(
        and(
          eq(passwordChanges.id, id),
          eq(passwordChanges.workspaceId, c.get("workspaceId")),
          c.env.mcp ? eq(passwordChanges.clientId, c.env.clientId!) : undefined,
        ),
      );
    const [result] = await (lock
      ? query.for("update", { of: [vaultEntries, passwordChanges] })
      : query);
    if (!result) throw unavailable();
    c.set("activityIds", [result.request.identityId]);
    return result;
  }

  function view(c: Context<Env>, row: Awaited<ReturnType<typeof load>>) {
    const { request, service, revision, mailbox } = row;
    return {
      id: request.id,
      identityId: request.identityId,
      ...(row.forwarded
        ? { accountId: row.accountId, accountLabel: row.accountLabel }
        : {}),
      service,
      reason: request.reason,
      expiresAt: request.expiresAt,
      status: state(request, revision),
      url: origin + "/workspace?view=Vault&passwordChange=" + request.id,
      inboxUrl: origin + "/workspace?view=Messages&inbox=" + request.identityId,
      ...(!c.env.mcp
        ? {
            clientId: request.clientId,
            mailbox,
            ...(row.forwarded ? { loginEmail: row.loginEmail } : {}),
          }
        : {}),
    };
  }

  api.post("/password-changes", async (c) => {
    const clientId = c.env.clientId;
    if (!c.env.mcp || !clientId) throw unavailable();
    const input = await read(c.req.raw, passwordRequest);
    const service = accountService(input.service);
    if (!service)
      return c.json({ error: "Invalid service name or website" }, 400);
    const workspaceId = c.get("workspaceId");
    const { identityId, reason, idempotencyKey: requestKey } = input;
    return c.json(
      await db.transaction(async (tx) => {
        const entries = await tx
          .select({ id: vaultEntries.id, revision: vaultEntries.revision })
          .from(vaultEntries)
          .innerJoin(inventory, accountLink)
          .where(
            and(
              eq(vaultEntries.workspaceId, workspaceId),
              eq(vaultEntries.identityId, identityId),
              eq(vaultEntries.serviceKey, service.key),
              input.accountId ? eq(inventory.id, input.accountId) : undefined,
            ),
          )
          .limit(2)
          .for("share");
        if (entries.length > 1)
          throw new HTTPException(409, {
            message: "Select a Forward account by accountId",
          });
        const [entry] = entries;
        if (!entry)
          throw new HTTPException(404, { message: "No matching Vault login" });
        await tx
          .insert(passwordChanges)
          .values({
            workspaceId,
            clientId,
            identityId,
            reason,
            requestKey,
            vaultId: entry.id,
            revision: entry.revision,
            expiresAt: new Date(Date.now() + windowMs),
          })
          .onConflictDoNothing();
        const [saved] = await tx
          .select()
          .from(passwordChanges)
          .where(
            and(
              eq(passwordChanges.workspaceId, workspaceId),
              eq(passwordChanges.requestKey, requestKey),
            ),
          );
        if (
          saved.clientId !== clientId ||
          saved.vaultId !== entry.id ||
          saved.reason !== reason
        )
          throw conflict();
        return view(c, await load(tx, c, saved.id));
      }),
    );
  });

  api.get("/password-changes/:id", async (c) =>
    c.json(view(c, await load(db, c, uuid(c.req.param("id"))))),
  );

  api.post("/password-changes/:id/review", async (c) => {
    if (c.env.mcp) throw unavailable();
    const { approve } = await read(
      c.req.raw,
      z.strictObject({ approve: z.boolean() }),
    );
    if (approve && !c.env.session.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const id = uuid(c.req.param("id"));
    return c.json(
      await db.transaction(async (tx) => {
        const row = await load(tx, c, id, true);
        const current = state(row.request, row.revision);
        // Decline may also revoke an unconsumed approval. Never refresh a grant.
        if (current !== "pending" && !(current === "approved" && !approve))
          throw conflict();
        const [request] = await tx
          .update(passwordChanges)
          .set(
            approve
              ? {
                  status: "approved",
                  expiresAt: new Date(Date.now() + windowMs),
                }
              : { status: "declined" },
          )
          .where(eq(passwordChanges.id, id))
          .returning();
        return view(c, { ...row, request });
      }),
    );
  });

  api.patch("/password-changes/:id", async (c) => {
    if (!c.env.mcp) throw unavailable();
    const id = uuid(c.req.param("id"));
    const { password } = await read(
      c.req.raw,
      accountInput.pick({ password: true }),
    );
    return c.json(
      await db.transaction(async (tx) => {
        const row = await load(tx, c, id, true);
        if (state(row.request, row.revision) !== "approved") throw conflict();
        await replace(
          tx,
          kek,
          row.request.workspaceId,
          row.request.vaultId,
          row.revision,
          password,
        );
        if (row.request.expiresAt.getTime() <= Date.now()) throw conflict();
        const [request] = await tx
          .update(passwordChanges)
          .set({ status: "completed" })
          .where(eq(passwordChanges.id, id))
          .returning();
        return view(c, { ...row, request });
      }),
    );
  });

  api.get("/password-changes/:id/mail", async (c) => {
    if (!c.env.mcp) throw unavailable();
    const row = await load(db, c, uuid(c.req.param("id")));
    const { request, revision } = row;
    if (
      request.reason !== "recovery" ||
      state(request, revision) !== "approved"
    )
      throw conflict();
    const host = accountService(row.service)?.key;
    const inboxUrl = view(c, row).inboxUrl;
    if (!host?.includes(".")) return c.json({ status: "manual", inboxUrl });
    // Headers are hints only. Never decrypt a message, return its subject or a
    // reset token, mark it read or automatically open an untrusted destination.
    const recent = await db
      .select({
        from: messages.fromAddress,
        sender: messages.sender,
        subject: messages.subject,
      })
      .from(messages)
      .where(
        and(
          eq(messages.identityId, request.identityId),
          gte(
            messages.receivedAt,
            new Date(request.expiresAt.getTime() - windowMs),
          ),
          lte(messages.receivedAt, new Date()),
        ),
      )
      .orderBy(desc(messages.receivedAt))
      .limit(101);
    // A reset header cannot distinguish two accounts using the same address.
    if (
      row.forwarded &&
      (
        await db
          .select({ id: inventory.id })
          .from(inventory)
          .where(
            and(
              eq(inventory.workspaceId, request.workspaceId),
              eq(inventory.identityId, request.identityId),
              eq(inventory.serviceKey, host),
            ),
          )
          .limit(2)
      ).length > 1
    )
      return c.json({ status: "manual", inboxUrl });
    const candidates = recent.filter((mail) => {
      const domain = (mail.from ?? mail.sender)
        .split("@")
        .at(-1)
        ?.toLowerCase();
      return (
        (domain === host || domain?.endsWith("." + host)) &&
        /\b(reset|recover(?:y)?|forgot(?:ten)?)\b|réinitialis|récupér|إعادة تعيين/i.test(
          mail.subject,
        )
      );
    });
    const status =
      recent.length > 100
        ? "manual"
        : candidates.length > 1
          ? "ambiguous"
          : candidates.length
            ? "candidate"
            : "waiting";
    return c.json({ status, inboxUrl });
  });
  return api;
}

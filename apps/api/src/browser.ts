import { randomBytes, randomInt, createHash } from "node:crypto";
import { and, eq, desc, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { accountService } from "@eachid/contracts";
import { browserRequest, type Phase } from "@eachid/contracts/browser";
import {
  browserJobs as jobs,
  identities,
  forwardingSources,
  domains,
  messages,
  vaultEntries,
} from "./schema";
import type { Database, AppEnv } from "./types";
import { linkSubscription, linkedUser, type Billing } from "./whop";
import { encryptValue } from "./crypto";

export type Job = typeof jobs.$inferSelect;
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const newGrant = () => randomBytes(32).toString("base64url");
const deny = (
  message: string,
  status: 400 | 403 | 404 | 409 | 410 | 422 = 403,
): never => {
  throw new HTTPException(status, { message });
};
export const clearSecrets = {
  grantHash: null,
  passwordHash: null,
  codeHash: null,
  codeUntil: null,
  expiresAt: null,
};
export const rateVersion = "luna-standard-2026-12-14";
export function visible(j: Job) {
  const {
    id,
    identityId,
    email,
    task,
    mode,
    target,
    status,
    phase,
    retries,
    reason,
    createdAt,
    startedAt,
    endedAt,
    timings,
    meter,
  } = j;
  return {
    id,
    identityId,
    email,
    task,
    mode,
    target: email ? target : "",
    status,
    phase,
    retries,
    reason,
    createdAt,
    startedAt,
    endedAt,
    timings,
    meter,
  };
}
export function site(value?: string) {
  const service = accountService(value ?? "");
  if (!service || !value?.startsWith("https://")) return null;
  const url = new URL(value);
  if (
    !accountService(url.origin) ||
    url.search ||
    url.hash ||
    url.hostname.endsWith(".") ||
    /(^|\.)(localhost|local|internal|lan|home|onion|eachid\.dev|eachid\.email)$/.test(
      url.hostname,
    )
  )
    return null;
  return url.href;
}
export async function activeInbox(
  db: Database,
  workspaceId: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(identities)
    .where(and(eq(identities.workspaceId, workspaceId), eq(identities.id, id)))
    .for("share");
  if (!row) return deny("Identity not found", 404);
  if (row.domainId) {
    const [match] = await db
      .select()
      .from(domains)
      .where(
        and(
          eq(domains.id, row.domainId),
          eq(domains.workspaceId, workspaceId),
          isNotNull(domains.verifiedAt),
          isNotNull(domains.routingVerifiedAt),
        ),
      )
      .for("share");
    if (!match) return deny("Choose an active domain", 422);
  } else if (!row.email.endsWith("@eachid.email"))
    return deny("Choose an active domain", 422);
  return row;
}

// A forwarded inbox receives mail for many accounts. Resolve the exact website
// before showing the owner an approval, then check the same address at execution.
export async function browserLoginEmail(
  db: Database, inbox: typeof identities.$inferSelect, target: string, task: Job["task"],
) {
  if (!inbox.isForwarding || task === "benchmark") return inbox.email;
  const key = accountService(target)!.key;
  const matches = await db.select({ email: forwardingSources.email }).from(forwardingSources)
    .where(and(eq(forwardingSources.workspaceId, inbox.workspaceId),
      sql`${key} = any(${forwardingSources.services})`)).limit(2).for("share");
  if (matches.length !== 1) return deny("Save a login address for this website in Forwarding first", 422);
  return matches[0].email;
}

export async function expireJobs(db: Database) {
  await db
    .update(jobs)
    .set({
      ...clearSecrets,
      status: "failed",
      endedAt: new Date(),
      reason: "Exercise expired",
    })
    .where(
      and(
        eq(jobs.mode, "local"),
        eq(jobs.status, "running"),
        lt(jobs.expiresAt, new Date()),
      ),
    );
}

// Keep the request key, usage and timings for accounting. An in-flight browser
// still reserves its origin until shutdown, but no longer needs the URL path.
export async function redactMailboxJobs(
  db: Database,
  mailbox?: { workspaceId: string; id: string },
) {
  const active = inArray(jobs.status, [
    "pending",
    "queued",
    "running",
    "paused",
  ]);
  await db
    .update(jobs)
    .set({
      ...clearSecrets,
      email: "",
      vaultId: null,
      target: sql`case when ${jobs.leaseUntil} is null then ''
      else substring(${jobs.target} from '^https?://[^/]+') end`,
      status: sql`case when ${active} then 'cancelled' else ${jobs.status} end`,
      reason: sql`case when ${active} then 'Mailbox removed' else ${jobs.reason} end`,
      endedAt: sql`coalesce(${jobs.endedAt}, now())`,
    })
    .where(
      mailbox
        ? and(
            eq(jobs.workspaceId, mailbox.workspaceId),
            eq(jobs.identityId, mailbox.id),
          )
        : sql`(${jobs.email} <> '' or (${jobs.target} <> '' and ${jobs.leaseUntil} is null))
        and not exists (select 1 from ${identities}
          where ${identities.id} = ${jobs.identityId}
          and ${identities.workspaceId} = ${jobs.workspaceId})`,
    );
}

export function startJobCleanup(db: Database) {
  let busy = false;
  let backfill = true;
  async function sweep() {
    if (busy) return;
    busy = true;
    try {
      await expireJobs(db);
      if (backfill) {
        // Check for mailboxes removed by older versions once at startup.
        await redactMailboxJobs(db);
        backfill = false;
      } else {
        await db
          .update(jobs)
          .set({ target: "" })
          .where(
            sql`${jobs.email} = '' and ${jobs.target} <> '' and ${jobs.leaseUntil} is null`,
          );
      }
    } catch {
      console.error("Browser job cleanup failed");
    } finally {
      busy = false;
    }
  }
  void sweep();
  const timer = setInterval(sweep, 60_000);
  return () => clearInterval(timer);
}
export function browserRoutes(
  db: Database,
  cloudUsers: string[] = [],
  origin: string,
  viewer: ((session: string) => Promise<string>) | undefined,
  read: <S extends z.ZodType>(req: Request, s: S) => Promise<z.output<S>>,
  uuid: (s: string) => string,
  billing?: Billing,
) {
  const api = new Hono<
    AppEnv & { Bindings: { session: { userId: string }; mcp?: boolean } }
  >();
  const allowed = new Set(cloudUsers);
  async function hasAccess(userId: string, workspace: string) {
    if (allowed.has(userId)) return true;
    if (!billing) return false;
    const id = await linkedUser(db, workspace);
    return id ? billing.active(id) : false;
  }
  const owned = (id: string, w: string) =>
    and(eq(jobs.id, uuid(id)), eq(jobs.workspaceId, w));
  const link = (job: Job) => ({
    ...visible(job),
    url:
      origin +
      (job.mode === "local"
        ? "/benchmark?id=" + job.id
        : "/workspace?view=Overview&task=" + job.id),
  });
  api.use("*", async (c, next) => {
    if (!c.get("isPersonal"))
      return c.json({ error: "Use your personal workspace" }, 403);
    return next();
  });
  api.post("/subscription", async (c) => {
    if (c.env.mcp) return deny("Workspace approval required");
    const { userId } = c.env.session,
      w = c.get("workspaceId");
    if (allowed.has(userId)) return c.json({ active: true });
    if (!billing)
      return c.json(
        { error: "Cloud checkout is unavailable. No payment was taken." },
        503,
      );
    const id = await linkedUser(db, w);
    if (id) return c.json({ active: await billing.active(id), linked: true });
    const match = await billing.match(userId);
    if (!match) return c.json({ active: false, checkout: billing.checkout });
    if (!(await linkSubscription(db, w, match)))
      return deny("Refresh and try again", 409);
    return c.json({ active: true, linked: true });
  });
  api.get("/", async (c) => {
    await expireJobs(db);
    const rows = await db
      .select()
      .from(jobs)
      .where(eq(jobs.workspaceId, c.get("workspaceId")))
      .orderBy(desc(jobs.createdAt))
      .limit(100);
    return c.json({
      cloud: await hasAccess(c.env.session.userId, c.get("workspaceId")),
      runs: rows.map(visible),
    });
  });
  api.post("/", async (c) => {
    const input = await read(c.req.raw, browserRequest),
      w = c.get("workspaceId");
    const { mode, task, identityId, idempotencyKey: requestKey } = input;
    if (mode === "cloud" && !(await hasAccess(c.env.session.userId, w)))
      return deny(
        "Activate Cloud at https://eachid.dev/workspace?view=Overview&plan=cloud",
      );
    if (task !== "benchmark" && mode === "local")
      return deny("Use your local agent for this site", 422);
    const target =
      task === "benchmark" ? origin + "/benchmark" : site(input.website);
    if (!target)
      return deny(
        "Use an HTTPS website without credentials, query or fragment",
        422,
      );
    const row = await db.transaction(async (tx) => {
      const inbox = await activeInbox(tx, w, identityId);
      const [created] = await tx
        .insert(jobs)
        .values({
          workspaceId: w,
          identityId,
          email: await browserLoginEmail(tx, inbox, target, task),
          mode,
          task,
          target,
          requestKey,
          status: "pending",
          phase: task === "signin" ? "signin" : "signup",
          meter: { version: rateVersion, calls: [], sessions: [] },
        })
        .onConflictDoNothing()
        .returning();
      if (created) return created;
      const [old] = await tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.workspaceId, w), eq(jobs.requestKey, requestKey)));
      if (
        old.identityId !== identityId ||
        old.mode !== mode ||
        old.task !== task ||
        old.target !== target
      )
        return deny(
          "Idempotency-Key was used for a different agent request",
          409,
        );
      return old;
    });
    return c.json(link(row));
  });
  api.get("/:id", async (c) => {
    await expireJobs(db);
    const [row] = await db
      .select()
      .from(jobs)
      .where(owned(c.req.param("id"), c.get("workspaceId")));
    if (!row) return deny("Job not found", 404);
    if (
      row.mode === "cloud" &&
      !allowed.has(c.env.session.userId) &&
      !(await linkedUser(db, row.workspaceId))
    )
      return deny("Cloud subscription required");
    return c.json(link(row));
  });
  api.post("/:id/cancel", async (c) => {
    const where = owned(c.req.param("id"), c.get("workspaceId"));
    const [job] = await db.select().from(jobs).where(where);
    if (!job) return deny("Job not found", 404);
    if (
      job.mode === "cloud" &&
      !allowed.has(c.env.session.userId) &&
      !(await linkedUser(db, job.workspaceId))
    )
      return deny("Cloud subscription required");
    const [row] = await db
      .update(jobs)
      .set({
        ...clearSecrets,
        status: "cancelled",
        reason: "Cancelled",
        endedAt: new Date(),
      })
      .where(
        and(
          where,
          inArray(jobs.status, ["pending", "queued", "running", "paused"]),
        ),
      )
      .returning();
    return c.json(link(row ?? job));
  });
  api.post("/:id/handoff", async (c) => {
    if (
      c.env.mcp ||
      !viewer ||
      !(await hasAccess(c.env.session.userId, c.get("workspaceId")))
    )
      return deny("Workspace approval required");
    const { resume } = await read(
      c.req.raw,
      z.strictObject({ resume: z.boolean() }),
    );
    const where = and(
      owned(c.req.param("id"), c.get("workspaceId")),
      eq(jobs.mode, "cloud"),
      eq(jobs.status, "paused"),
      isNotNull(jobs.lease),
    );
    const [job] = await db.select().from(jobs).where(where);
    if (!job || !job.sessions.length) return deny("Session ended", 410);
    if (!resume) return c.json({ url: await viewer(job.sessions.at(-1)!) });
    const [resumed] = await db
      .update(jobs)
      .set({ status: "running", reason: null })
      .where(where)
      .returning({ id: jobs.id });
    if (!resumed) return deny("Session ended", 410);
    return c.json({ resumed: true });
  });
  api.post("/:id/start", async (c) => {
    if (c.env.mcp) return deny("Workspace approval required");
    const where = owned(c.req.param("id"), c.get("workspaceId"));
    const approval = await read(
      c.req.raw,
      z.strictObject({
        target: z.string(),
        identityId: z.uuid(),
        task: browserRequest.shape.task,
        approveVault: z.boolean(),
      }),
    );
    return c.json(
      await db.transaction(async (tx) => {
        const [job] = await tx.select().from(jobs).where(where).for("update");
        if (
          !job ||
          job.target !== approval.target ||
          job.identityId !== approval.identityId ||
          job.task !== approval.task
        )
          return deny("Review this task again", 409);
        const { workspaceId: w, identityId, task } = job;
        const inbox = await activeInbox(tx, w, identityId);
        if (job.mode === "cloud") {
          if (
            !approval.approveVault ||
            (!allowed.has(c.env.session.userId) &&
              (!billing || !(await linkedUser(tx, w))))
          )
            return deny("Workspace approval required");
          if (job.status !== "pending")
            return deny("Task already processed", 409);
          let vaultId = null;
          if (task !== "benchmark") {
            if (job.email !== await browserLoginEmail(tx, inbox, job.target, task))
              return deny("The forwarding address changed. Review a new task", 409);
            const key = accountService(job.target)!.key;
            const [match] = await tx
              .select({ id: vaultEntries.id })
              .from(vaultEntries)
              .where(
                and(
                  eq(vaultEntries.workspaceId, w),
                  eq(vaultEntries.identityId, identityId),
                  eq(vaultEntries.serviceKey, key),
                ),
              );
            if (task === "signin" && !match)
              return deny("Save this account in Vault first", 409);
            if (task === "signup" && match)
              return deny("This mailbox already has a saved login", 409);
            vaultId = match?.id ?? null;
          }
          await tx
            .update(jobs)
            .set({
              status: "queued",
              queuedAt: sql`clock_timestamp()`,
              vaultId,
            })
            .where(where);
          return { queued: true };
        }
        if (
          job.status !== "pending" &&
          !(
            job.status === "running" &&
            job.expiresAt &&
            job.expiresAt > new Date()
          )
        )
          return deny("Start a new exercise", 410);
        const grant = newGrant(),
          now = new Date();
        await tx
          .update(jobs)
          .set({
            status: "running",
            grantHash: digest(grant),
            startedAt: job.startedAt ?? now,
            phaseAt: job.phaseAt ?? now,
            expiresAt: job.expiresAt ?? new Date(Date.now() + 900000),
          })
          .where(where);
        return { grant, phase: job.phase, email: inbox.email };
      }),
    );
  });
  return api;
}

const step = z.discriminatedUnion("phase", [
  z.strictObject({
    phase: z.literal("signup"),
    email: z.email().toLowerCase(),
    password: z.string().min(12).max(128),
  }),
  z.strictObject({
    phase: z.literal("signin"),
    email: z.email().toLowerCase(),
    password: z.string().min(12).max(128),
  }),
  z.strictObject({
    phase: z.literal("verify"),
    code: z.string().regex(/^\d{6}$/),
  }),
  z.strictObject({ phase: z.literal("logout") }),
]);
export async function exercise(
  db: Database,
  kek: CryptoKey,
  id: string,
  auth: string | undefined,
  body: unknown,
) {
  const token = /^Bearer ([\w-]{43})$/.exec(auth ?? "")?.[1];
  if (!token) return deny("Invalid exercise");
  const data = step.safeParse(body);
  if (!data.success) return deny("Check the fields and try again", 400);
  const input = data.data;
  return db.transaction(async (tx) => {
    const [j] = await tx
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.id, id),
          eq(jobs.grantHash, digest(token)),
          eq(jobs.task, "benchmark"),
        ),
      )
      .for("update");
    const now = new Date();
    if (!j || j.status !== "running" || !j.expiresAt || j.expiresAt <= now)
      return deny("Exercise expired", 410);
    if (j.phase !== input.phase) return deny("Step already processed", 409);
    const inbox = await activeInbox(tx, j.workspaceId, j.identityId);
    const fail = async (reason: string, terminal = false) => {
      const retries = j.retries + 1;
      const done = terminal || retries >= 5;
      await tx
        .update(jobs)
        .set({
          retries,
          ...(done
            ? {
                ...clearSecrets,
                status: "failed" as const,
                reason,
                endedAt: now,
              }
            : {}),
        })
        .where(eq(jobs.id, id));
      return { error: reason, failed: done };
    };
    let next: Phase;
    const changes: Partial<Job> = {};
    if ("email" in input && input.email !== inbox.email)
      return fail("Use the assigned inbox");
    if (input.phase === "signup") {
      const code = String(randomInt(1000000)).padStart(6, "0");
      changes.passwordHash = await Bun.password.hash(input.password, {
        algorithm: "argon2id",
        memoryCost: 19456,
        timeCost: 2,
      });
      changes.codeHash = await Bun.password.hash(code, {
        algorithm: "argon2id",
        memoryCost: 19456,
        timeCost: 2,
      });
      changes.codeUntil = new Date(Date.now() + 300000);
      const messageId = crypto.randomUUID(),
        sender = "benchmark@eachid.dev";
      const envelope = await encryptValue(
        kek,
        j.workspaceId,
        messageId,
        "Your verification code is " +
          code +
          ".\n\nThis code expires in five minutes. Use it only in the EachID benchmark.",
        "message",
      );
      await tx.insert(messages).values({
        id: messageId,
        identityId: j.identityId,
        deliveryId: "benchmark-" + id,
        ...envelope,
        sender,
        fromAddress: sender,
        senderName: "EachID Benchmark",
        subject: "Verify your benchmark account · " + id.slice(0, 8),
        isSpam: false,
        truncated: false,
        receivedAt: now,
      });
      next = "verify";
    } else if (input.phase === "verify") {
      if (!j.codeUntil || j.codeUntil <= now) return fail("Code expired", true);
      if (!j.codeHash || !(await Bun.password.verify(input.code, j.codeHash)))
        return fail("Incorrect code");
      changes.codeHash = null;
      changes.codeUntil = null;
      next = "logout";
    } else if (input.phase === "logout") {
      next = "signin";
      changes.grantHash = null;
    } else {
      if (
        !j.passwordHash ||
        !(await Bun.password.verify(input.password, j.passwordHash))
      )
        return fail("Incorrect password");
      next = "complete";
      Object.assign(changes, clearSecrets);
      if (j.mode === "local") {
        changes.status = "success";
        changes.endedAt = new Date();
      }
    }
    const end = new Date();
    await tx
      .update(jobs)
      .set({
        ...changes,
        phase: next,
        phaseAt: end,
        timings: {
          ...j.timings,
          [j.phase]: end.getTime() - j.phaseAt!.getTime(),
        },
      })
      .where(eq(jobs.id, id));
    return { phase: next };
  });
}

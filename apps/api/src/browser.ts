import { readJson as read, idParam as uuid } from "./request";
import { randomBytes, randomInt, createHash } from "node:crypto";
import { and, eq, desc, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { accountService } from "@eachid/contracts";
import { dailyCredits, validMonth, cloudScope, creditsExhausted, depleted, monthlyUsage } from "./cloud-usage";
import { browserRequest, credits, monthlyCloudCredits, type CloudUsage, type Phase } from "@eachid/contracts/browser";
import {
  browserJobs as jobs,
  identities,
  forwardingSources, inventory,
  domains,
  messages,
  vaultEntries,
} from "./schema";
import type { Database, AppEnv } from "./types";
import { linkSubscription, linkedUser, type Billing } from "./whop";
import { accountLink } from "./directory";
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
  const waived = !!meter.creditsWaived || (mode === "cloud" && (status === "failed" || status === "cancelled"));
  return {
    id,
    identityId,
    email,
    task,
    mode,
    target: email ? target : "",
    accountId: j.accountId,
    accountLabel: j.accountLabel,
    credits: status === "success" ? credits(meter) : 0,
    // A historical signup predating outcome tracking may have a saved
    // credential even though it has no recorded Vault binding.
    credentialSaved: task !== "signup" ? null : j.vaultId ? true
      : status === "failed" || status === "cancelled" ? false : null,
    status,
    phase,
    retries,
    reason,
    createdAt,
    startedAt,
    endedAt,
    timings,
    pendingCredits: !waived && (!!meter.incomplete || meter.sessions.some(s=>s.pending) || (Boolean(startedAt) && !endedAt)),
    creditsWaived: waived,
  };
}
export function site(value?: string) {
  const service = accountService(value ?? "");
  if (!service || !value?.startsWith("https://")) return null;
  if (/[?#\\]/.test(value) || !URL.canParse(value)) return null;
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
// before queueing the task, then check the same address at execution.
async function browserLogin(
  db: Database,
  inbox: typeof identities.$inferSelect,
  target: string,
  task: Job["task"],
  selection: { accountId?: string; loginEmail?: string },
) {
  const { accountId, loginEmail } = selection;
  const empty = { accountId: null, accountLabel: null, vaultId: null };
  if (!inbox.isForwarding || task === "benchmark") {
    if (accountId || loginEmail) return deny("Only Forward website tasks accept a selection", 422);
    return { ...empty, email: inbox.email };
  }
  const key = accountService(target)!.key;
  const scope = and(
    eq(inventory.workspaceId, inbox.workspaceId),
    eq(inventory.identityId, inbox.id),
    eq(inventory.serviceKey, key),
  );
  const sources = await db
    .select({ email: forwardingSources.email })
    .from(forwardingSources)
    .where(and(
      eq(forwardingSources.workspaceId, inbox.workspaceId),
      sql`${key} = any(${forwardingSources.services})`,
    )).for("share");
  const mapped = sources.length === 1 ? sources[0].email : null;
  if (task === "signup") {
    if (accountId) return deny("An existing account cannot be used for signup", 422);
    const email = loginEmail ?? mapped;
    if (!email || !sources.some(s => s.email === email))
      return deny("Select a mapped loginEmail with resolve_account_context before Cloud signup", sources.length ? 409 : 422);
    const [existing] = await db.select({ id: inventory.id }).from(inventory)
      .where(and(scope, sql`(${inventory.loginEmail} is null or lower(${inventory.loginEmail}) = ${email})`))
      .limit(1).for("share");
    if (existing) return deny("This login is already registered. Use Local for a separate website username.", 409);
    return { ...empty, email };
  }
  const accounts = await db
    .select({ accountId: inventory.id, accountLabel: inventory.accountLabel,
      email: inventory.loginEmail, status: inventory.status, vaultId: vaultEntries.id })
    .from(inventory)
    .leftJoin(vaultEntries, accountLink)
    .where(and(scope, accountId ? eq(inventory.id, accountId) : undefined))
    .limit(2).for("share", { of: inventory });
  if (accounts.length > 1 || (!accountId && sources.length > 1))
    return deny("Select an accountId locally with resolve_account_context before Cloud sign-in", 409);
  const account = accounts[0];
  if (!account?.vaultId || account.status !== "active")
    return deny("Select an active Vault account for this website and mailbox", 409);
  const email = account.email ?? mapped;
  if (!email || !z.email().safeParse(email).success || (loginEmail && loginEmail !== email) ||
      (sources.length && !sources.some(s => s.email === email)))
    return deny("Check the forwarding address for this account", 409);
  return { accountId: account.accountId, accountLabel: account.accountLabel, vaultId: account.vaultId, email };
}

export async function checkBrowserLogin(db: Database, inbox: typeof identities.$inferSelect, job: Job) {
  const current = await browserLogin(db, inbox, job.target, job.task, {
    accountId: job.accountId ?? undefined,
    loginEmail: inbox.isForwarding && job.task !== "benchmark" ? job.email : undefined,
  });
  if (current.email !== job.email || current.accountId !== job.accountId ||
      current.accountLabel !== job.accountLabel || (job.accountId && current.vaultId !== job.vaultId))
    return deny("The selected login changed. Review a new task", 409);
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
      accountId: null,
      accountLabel: null,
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
  async function queueCloud(
    tx: Database,
    inbox: typeof identities.$inferSelect,
    job: Job,
    userId: string,
  ) {
    const { workspaceId: w, identityId, task } = job;
    if (!allowed.has(userId) && (!billing || !(await linkedUser(tx, w))))
      return deny("Workspace approval required");
    if (job.status !== "pending")
      return deny("Task already processed", 409);
    if (!allowed.has(userId) && await depleted(tx, w))
      return deny(creditsExhausted, 409);
    let vaultId = job.vaultId;
    if (task !== "benchmark") await checkBrowserLogin(tx, inbox, job);
    if (task === "signup" && !inbox.isForwarding) {
      const [existing] = await tx.select({ id: inventory.id }).from(inventory).where(and(
        eq(inventory.workspaceId, w), eq(inventory.identityId, identityId),
        eq(inventory.serviceKey, accountService(job.target)!.key),
      )).limit(1);
      if (existing) return deny("This inbox is already registered or pending on this site", 409);
    }
    if (task !== "benchmark" && !inbox.isForwarding) {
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
        ).for("share");
      if (task === "signin" && !match)
        return deny("Save this account in Vault first", 409);
      if (task === "signup" && match)
        return deny("This mailbox already has a saved login", 409);
      vaultId = match?.id ?? null;
    }
    const [queued] = await tx
      .update(jobs)
      .set({
        status: "queued",
        queuedAt: sql`clock_timestamp()`,
        vaultId,
      })
      .where(owned(job.id, w))
      .returning();
    return queued;
  }
  const link = (job: Job) => ({
    ...visible(job),
    url:
      origin +
      (job.mode === "local"
        ? "/benchmark?id=" + job.id
        : "/workspace?view=Overview&task=" + job.id),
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
  api.get("/cloud", async (c) => {
    const query = z.object({
      page: z.coerce.number().int().min(1).max(1000000).default(1),
      status: z.enum(["all", "active", "finished"]).default("all"),
    }).safeParse(c.req.query());
    if (!query.success) return deny("Invalid task filters", 400);
    const { page, status } = query.data;
    const size = 20;
    const scope = cloudScope(c.get("workspaceId"));
    const active = inArray(jobs.status, ["pending", "queued", "running", "paused"]);
    const where = and(scope, status === "all" ? undefined : status === "active" ? active : sql`not (${active})`);
    const [rows, [counts]] = await Promise.all([
      db.select().from(jobs)
        .where(where)
        .orderBy(
          sql`case ${jobs.status} when 'running' then 0 when 'queued' then 1 when 'pending' then 2 else 3 end`,
          sql`case when ${jobs.status} = 'queued' then ${jobs.queuedAt} end`,
          desc(jobs.createdAt), jobs.id,
        )
        .limit(size).offset((page - 1) * size),
      db.select({
        total: sql<number>`count(*) filter (where ${where})::int`,
        active: sql<number>`count(*) filter (where ${active})::int`,
        pending: sql<number>`count(*) filter (where ${jobs.status} = 'pending')::int`,
        queued: sql<number>`count(*) filter (where ${jobs.status} = 'queued')::int`,
        running: sql<number>`count(*) filter (where ${jobs.status} = 'running')::int`,
      }).from(jobs).where(scope),
    ]);
    return c.json({ items: rows.map(visible), page, size, ...counts });
  });

  api.get("/notifications", async (c) => {
    // Keep the nav poll independent of billing checks and sensitive task details.
    const items = await db.select({
      id: jobs.id,
      task: jobs.task,
      status: jobs.status,
      endedAt: jobs.endedAt,
      target: sql<string>`case when ${jobs.email} = '' then '' else substring(${jobs.target} from '^https?://[^/]+') end`,
    }).from(jobs)
      .where(and(cloudScope(c.get("workspaceId")), isNotNull(jobs.endedAt)))
      .orderBy(desc(jobs.endedAt), jobs.id)
      .limit(15);
    return c.json({ items });
  });

  api.get("/usage", async (c) => {
    // Keep billing links and payment details out of ordinary usage responses.
    const billingDetails = c.req.query("details") === "billing";
    if (billingDetails && c.env.mcp) return deny("Workspace session required");
    const workspaceId = c.get("workspaceId");
    const user = c.env.session.userId;
    const month=c.req.query("month");
    if(month !== undefined && !validMonth(month)) return deny("Invalid usage month",400);
    let renewal: Awaited<ReturnType<NonNullable<Billing["renewal"]>>> = null;
    let plan: CloudUsage["plan"];
    if (allowed.has(user)) plan = "complimentary";
    else if (!billing) plan = "unavailable";
    else {
      const id = await linkedUser(db, workspaceId);
      if (!id) plan = "unlinked";
      else {
        const active = await billing.active(id).catch(() => null);
        if(active && billing.renewal) renewal=await billing.renewal(id, billingDetails).catch(()=>null);
        plan = active === null ? "unknown" : active ? "active" : "inactive";
      }
    }
    const at=month ? new Date(month+"-01T00:00:00Z") : new Date();
    const { credits, from, until, started,succeeded,failed,cancelled,pending,sessions,modelCalls } = await monthlyUsage(db, workspaceId,at);
    const included = plan === "active" ? monthlyCloudCredits : null;
    return c.json({
      from,until,started,succeeded,failed,cancelled,pending,sessions,modelCalls, plan, creditsIncluded: included,
      cardLast4: billingDetails ? renewal?.cardLast4 ?? null : null, periodEnd: renewal?.periodEnd ?? null,
      nextPaymentAt:renewal?.nextPaymentAt??null,cancelAtPeriodEnd:renewal?.cancelAtPeriodEnd??null,manageUrl: billingDetails ? renewal?.manageUrl ?? null : null,
      daily:await dailyCredits(db,workspaceId,new Date(from),new Date(until),included),
      creditsUsed: included === null ? credits : Math.min(included, credits),
      creditsRemaining: included === null ? null : Math.max(0, included - credits),
    } satisfies CloudUsage);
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
    if (task === "benchmark" && (input.website !== undefined || input.accountId || input.loginEmail))
      return deny("Benchmarks do not accept website or account details", 422);
    if (task !== "benchmark" && mode === "local")
      return deny("Use your local agent for this site", 422);
    const target =
      task === "benchmark" ? origin + "/benchmark" : site(input.website);
    if (!target)
      return deny(
        "Use an HTTPS website without credentials, query or fragment",
        422,
      );
    if (mode === "cloud" && !(await hasAccess(c.env.session.userId, w)))
      return deny("Activate Cloud at https://eachid.dev/workspace?view=Overview&plan=cloud");
    const row = await db.transaction(async (tx) => {
      const inbox = await activeInbox(tx, w, identityId);
      // An accepted signup can already have created the inventory row.
      // A retry must return that task without attempting a second signup.
      const sameKey = and(eq(jobs.workspaceId, w), eq(jobs.requestKey, requestKey));
      if (task === "signup" && inbox.isForwarding && !input.accountId) {
        const [prior] = await tx.select().from(jobs).where(sameKey);
        if (prior && prior.identityId === identityId && prior.mode === mode &&
            prior.task === task && prior.target === target &&
            (!input.loginEmail || input.loginEmail === prior.email)) return prior;
      }
      const login = await browserLogin(tx, inbox, target, task, input);
      const [created] = await tx
        .insert(jobs)
        .values({
          workspaceId: w,
          identityId,
          ...login,
          mode,
          task,
          target,
          requestKey,
          status: "pending",
          phase: task === "signin" ? "signin" : "signup",
          meter: { version: rateVersion, calls: [], sessions: [],
            source: c.env.mcp ? "MCP" : "API",
            websiteTaskVersion: task === "benchmark" ? undefined : 1 },
        })
        .onConflictDoNothing()
        .returning();
      // Only a new, fully authorized MCP signup can start here. A replay
      // must never approve a pending proposal or requeue a completed job.
      if (created && c.env.mcp && mode === "cloud" && task === "signup")
        return queueCloud(tx, inbox, created, c.env.session.userId);
      if (created) return created;
      const [old] = await tx
        .select()
        .from(jobs)
        .where(sameKey);
      if (
        old.identityId !== identityId ||
        old.mode !== mode ||
        old.task !== task ||
        old.email !== login.email ||
        old.accountId !== login.accountId ||
        (login.accountId && old.vaultId !== login.vaultId) ||
        old.target !== target
      )
        return deny(
          "Idempotency-Key was used for a different agent request",
          409,
        );
      return old;
    });
    c.set("activityIds", [row.identityId]);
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
    c.set("activityIds", [job.identityId]);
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
        if (job.task !== "benchmark" && (job.mode !== "cloud" || job.meter.websiteTaskVersion !== 1))
          return deny("Request a new Cloud task", 410);
        const { workspaceId: w, identityId } = job;
        c.set("activityIds", [identityId]);
        const inbox = await activeInbox(tx, w, identityId);
        if (job.mode === "cloud") {
          if (!approval.approveVault) return deny("Workspace approval required");
          await queueCloud(tx, inbox, job, c.env.session.userId);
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

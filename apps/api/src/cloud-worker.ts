import {
  or,
  and,
  eq,
  isNotNull,
  isNull,
  lt,
  sql,
  inArray,
  notInArray,
} from "drizzle-orm";
import type { Database } from "./types";
import { browserKeyId, loadBrowserKey } from "./browser-keys";
import { browserJobs as jobs, workspaces } from "./schema";
import { clearSecrets, type Job } from "./browser";
import { drive, TaskFailed, type Driver } from "./cloud-drive";
import { record } from "./failed-traces";
import {
  providers,
  browserTimeoutMinutes,
  pending,
  ProviderError,
  type CloudConfig,
  type Fetch,
} from "./cloud-provider";

const maxBrowsers = 10;
export function cloudConfig(env: NodeJS.ProcessEnv): CloudConfig | undefined {
  const {
    OPENAI_API_KEY: openaiKey,
    BROWSER_USE_API_KEY: browserKey,
    CLOUD_OWNER_CLERK_USER_ID: owner,
  } = env;
  if (env.CLOUD_BROWSER_ENABLED !== "true" || !openaiKey) return;
  const limit = Number(env.CLOUD_BROWSER_CONCURRENCY ?? maxBrowsers);
  const additional = (env.CLOUD_ADDITIONAL_CLERK_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^user_[a-zA-Z0-9_-]+$/.test(id));
  return {
    users: browserKey && owner?.startsWith("user_") ? [...new Set([owner, ...additional])] : [],
    openaiKey,
    browserKey: browserKey ?? "",
    // SOLVE_CAPTCHAS=0 (default) permits solving on EachID's benchmark only.
    // 1 = all websites, including third parties. An unsupported value disables solving.
    captchaSolving:
      env.SOLVE_CAPTCHAS === "1"
        ? "all"
        : (env.SOLVE_CAPTCHAS ?? "0") === "0"
          ? "benchmark"
          : "none",
    concurrency:
      Number.isInteger(limit) && limit >= 1
        ? Math.min(limit, maxBrowsers)
        : maxBrowsers,
    proxyCountry: env.BROWSER_PROXY_COUNTRY ?? "us",
  };
}

export function worker(
  db: Database,
  kek: CryptoKey,
  config: CloudConfig & { credentialKek?: CryptoKey },
  override?: ReturnType<typeof providers> | Fetch,
  execute: (d: Driver) => Promise<void> = drive,
) {
  // A queued job stays bound to the key version approved for it. Never retry
  // a removed key with another tenant's credentials or the server fallback.
  async function forJob(job: Job) {
    let browserKey: string | undefined;
    if (job.browserKeyId) {
      if (!config.credentialKek) throw new ProviderError("Browser Use key unavailable");
      browserKey = await loadBrowserKey(db, config.credentialKek, job.workspaceId, job.browserKeyId);
    } else if (config.users.length && config.browserKey) {
      const [owner] = await db.select({ user: workspaces.clerkUserId })
        .from(workspaces).where(eq(workspaces.id, job.workspaceId));
      if (owner && config.users.includes(owner.user)) browserKey = config.browserKey;
    }
    if (!browserKey) throw new ProviderError("Browser Use key changed or removed. Request a new Cloud task.");
    if (override && typeof override !== "function") return override;
    return providers({ ...config, browserKey }, override);
  }

  // Older website tasks were retired during the Vault transition. Never replay them.
  const websiteJob = sql`coalesce(${jobs.meter}->>'websiteTaskVersion', '') = '1'`;
  const running = new Set<Promise<void>>();
  // An unconfirmed allocation or shutdown may still occupy a provider slot.
  const shutdownDeadline = () =>
    new Date(Date.now() + browserTimeoutMinutes * 60000);
  async function claim() {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(124550, 2)`);
      // Cancellation in progress and shutdown holds still use capacity.
      const active = await tx
        .select({
          workspace: jobs.workspaceId,
          target: jobs.target,
          task: jobs.task,
        })
        .from(jobs)
        .where(and(eq(jobs.mode, "cloud"), isNotNull(jobs.leaseUntil)));
      if (active.length >= Math.min(config.concurrency, maxBrowsers)) return;
      // Personal workspaces have one unique Clerk user. Consider only each
      // idle user's oldest approval so a busy user cannot block the queue.
      const heads = tx
        .selectDistinctOn([jobs.workspaceId], { id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.mode, "cloud"),
            eq(jobs.status, "queued"),
            or(eq(jobs.task, "benchmark"), websiteJob),
            notInArray(
              jobs.workspaceId,
              active.map((a) => a.workspace),
            ),
          ),
        )
        .orderBy(jobs.workspaceId, jobs.queuedAt, jobs.id);
      const blocked = active
        .filter((a) => a.task !== "benchmark")
        .filter((a) => URL.canParse(a.target))
        .map((a) => new URL(a.target).origin);
      const [job] = await tx
        .select()
        .from(jobs)
        .where(
          and(
            inArray(jobs.id, heads),
            eq(jobs.mode, "cloud"),
            eq(jobs.status, "queued"),
            ...blocked.map(
              (origin) => sql`not starts_with(${jobs.target}, ${origin + "/"})`,
            ),
          ),
        )
        .orderBy(jobs.queuedAt, jobs.id)
        .limit(1)
        .for("update", { of: jobs, skipLocked: true });
      if (!job) return;
      const now = new Date();
      const [claimed] = await tx
        .update(jobs)
        .set({
          status: "running",
          startedAt: now,
          phaseAt: now,
          lease: crypto.randomUUID(),
          leaseUntil: new Date(Date.now() + 60000),
        })
        .where(eq(jobs.id, job.id))
        .returning();
      return claimed;
    });
  }
  async function processJob(job: Job) {
    job.meter.trace = { events: [] };
    record(job, { phase: job.phase, event: "Worker started" });
    const signal = new AbortController(),
      where = and(eq(jobs.id, job.id), eq(jobs.lease, job.lease!));
    const check = async () => {
      signal.signal.throwIfAborted();
      const [current] = await db
        .select()
        .from(jobs)
        .where(and(where, eq(jobs.status, "running")));
      if (!current) throw Error("Stopped");
      return current;
    };
    const timer = setTimeout(() => signal.abort(), 300000);
    let busy = false;
    const heartbeat = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const [row] = await db
          .update(jobs)
          .set({ leaseUntil: new Date(Date.now() + 60000) })
          .where(and(where, eq(jobs.status, "running")))
          .returning({ id: jobs.id });
        if (!row) signal.abort();
      } catch {
        signal.abort();
      } finally {
        busy = false;
      }
    }, 2000);
    const saveMeter = async () => {
      await db
        .update(jobs)
        .set({ meter: job.meter, sessions: job.sessions })
        .where(where);
    };
    let provider: ReturnType<typeof providers>;
    const session: Driver["session"] = async (phase, run) => {
      await check();
      if (job.browserKeyId && await browserKeyId(db, job.workspaceId) !== job.browserKeyId)
        throw new ProviderError("Browser Use key changed or removed");
      if (job.meter.sessions.some((s) => !s.stopped))
        throw new ProviderError("Previous browser shutdown not confirmed");
      record(job, { phase, event: "Browser requested" });
      await saveMeter();
      const remote = await provider
        .start(job.id, phase, job.task === "benchmark")
        .catch(async (err) => {
          job.meter.incomplete = true;
          await saveMeter();
          throw err;
        });
      record(job, { phase, event: "Browser allocated" });
      const i = job.sessions.push(remote.id) - 1;
      job.meter.sessions.push(pending(phase));
      try {
        await saveMeter();
        await check();
        const url = await provider.connection(remote);
        await check();
        return await run(url);
      } finally {
        job.meter.sessions[i] = await provider
          .stop(remote.id, phase)
          .catch(() => pending(phase));
        record(job, { phase, event: job.meter.sessions[i].stopped ? "Browser stopped" : "Shutdown pending" });
        await saveMeter();
      }
    };
    let status: "success" | "failed" = "success",
      reason: string | null = null;
    try {
      if (job.task !== "benchmark" && job.meter.websiteTaskVersion !== 1)
        throw new TaskFailed("Request a new Cloud task");
      provider = await forJob(job);
      await execute({
        db,
        kek,
        credentialKek: job.task === "benchmark" ? undefined : config.credentialKek,
        job,
        provider,
        session,
        check,
        saveMeter,
        signal: signal.signal,
      });
      const current = await check();
      if (job.task === "benchmark" && current.phase !== "complete")
        throw Error("Incomplete");
      if (job.task === "signup" && !current.vaultId)
        throw new TaskFailed("Could not confirm that the login was saved in Vault");
    } catch (e) {
      status = "failed";
      record(job, {
        phase: job.meter.trace?.events.at(-1)?.phase ?? job.phase, event: "Worker failed",
        result: signal.signal.aborted ? "aborted" : e instanceof TaskFailed ? "task"
          : e instanceof ProviderError ? "provider" : e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unexpected",
      });
      // Preserve the legacy task metric for older clients. Actual provider
      // charges can include failed sessions and remain in the operator report.
      job.meter.creditsWaived = true;
      reason =
        e instanceof TaskFailed || e instanceof ProviderError
          ? e.message
          : signal.signal.aborted
            ? "Session ended or timed out"
            : "Browser or model unavailable";
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timer);
      if (status === "success") delete job.meter.trace;
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({
            ...clearSecrets,
            meter: job.meter,
            status,
            reason,
            endedAt: new Date(),
            ...(status === "success" ? { phase: "complete" as const } : {}),
          })
          .where(and(where, eq(jobs.status, "running")));
        const hold =
          job.meter.incomplete || job.meter.sessions.some((s) => !s.stopped);
        await tx
          .update(jobs)
          .set({ lease: null, leaseUntil: hold ? shutdownDeadline() : null })
          .where(where);
      });
    }
  }
  // Resume each bounded scan after the last job attempted, wrapping at the
  // end. An unavailable provider or a permanently missing bill must not
  // keep the same jobs at the front of every pass.
  let lostCursor: string | undefined,
    sessionCursor: string | undefined;
  const recoveryOrder = (cursor?: string) =>
    cursor ? [sql`${jobs.id} <= ${cursor}::uuid`, jobs.id] : [jobs.id];
  async function recover() {
    // Retire pre-upgrade requests without allocating sessions.
    await db.update(jobs).set({
      ...clearSecrets, status: "cancelled", reason: "Request a new Cloud task", endedAt: new Date(),
    }).where(and(
      eq(jobs.mode, "cloud"), inArray(jobs.task, ["signup", "signin"]),
      sql`not (${websiteJob})`, inArray(jobs.status, ["pending", "queued"]),
    ));
    // Never repeat a possibly submitted form. Close orphaned sessions and reconcile costs.
    await db
      .update(jobs)
      .set({
        ...clearSecrets,
        status: "failed",
        reason: "Interrupted worker",
        meter: sql`jsonb_set(${jobs.meter}, '{creditsWaived}', 'true'::jsonb)`,
        endedAt: new Date(),
        lease: null,
        leaseUntil: shutdownDeadline(),
      })
      .where(
        and(
          eq(jobs.mode, "cloud"),
          or(
            // Shutdown any legacy handoffs left behind during rollout.
            eq(jobs.status, "paused"),
            and(eq(jobs.status, "running"), lt(jobs.leaseUntil, new Date())),
          ),
        ),
      );
    await db
      .update(jobs)
      .set({ lease: null, leaseUntil: shutdownDeadline() })
      .where(
        and(
          eq(jobs.mode, "cloud"),
          isNotNull(jobs.lease),
          lt(jobs.leaseUntil, new Date()),
        ),
      );
    await db
      .update(jobs)
      .set({ leaseUntil: null })
      .where(
        and(
          eq(jobs.mode, "cloud"),
          isNull(jobs.lease),
          lt(jobs.leaseUntil, new Date()),
        ),
      );
    // Recover the allocation even when the create response never reached us.
    // Scope lookup to the owner, the job UUID and the missing phase. No replay.
    const lost = await db
      .select({ job: jobs })
      .from(jobs)
      .where(
        and(
          eq(jobs.mode, "cloud"),
          inArray(jobs.status, ["cancelled", "failed"]),
          inArray(jobs.phase, ["signup", "signin"]),
          sql`${jobs.lease} is null and ${jobs.endedAt} > now() - interval '24 hours'`,
          sql`(${jobs.meter}->>'incomplete' = 'true' or ${jobs.reason} = 'Interrupted worker')`,
          sql`not exists (
            select 1 from jsonb_array_elements(${jobs.meter}->'sessions') as s
            where s->>'phase' = ${jobs.phase}
          )`,
        ),
      )
      .orderBy(...recoveryOrder(lostCursor))
      .limit(20);
    for (const { job } of lost) {
      lostCursor = job.id;
      const provider = await forJob(job).catch(() => undefined);
      if (!provider) continue;
      const found = await provider
        .find(job.id, job.phase)
        .catch(() => undefined);
      if (!found || job.sessions.includes(found.id)) continue;
      job.sessions.push(found.id);
      job.meter.sessions.push(pending(job.phase));
      delete job.meter.incomplete;
      await db
        .update(jobs)
        .set({ sessions: job.sessions, meter: job.meter })
        .where(and(eq(jobs.id, job.id), sql`${jobs.lease} is null`));
    }
    const rows = await db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.mode, "cloud"),
          inArray(jobs.status, ["cancelled", "success", "failed"]),
          sql`${jobs.lease} is null and exists (
            select 1 from jsonb_array_elements(${jobs.meter}->'sessions') as s
            where (s->>'pending' = 'true' and s->>'stopped' is distinct from 'true')
              or (s->>'reconciled' is distinct from 'true' and ${jobs.endedAt} < now() - interval '45 seconds')
          )`,
        ),
      )
      .orderBy(...recoveryOrder(sessionCursor))
      .limit(10);
    for (const job of rows) {
      sessionCursor = job.id;
      const provider = await forJob(job).catch(() => undefined);
      if (!provider) continue;
      for (const [i, s] of job.meter.sessions.entries()) {
        if (s.pending && !s.stopped)
          job.meter.sessions[i] = await provider
            .stop(job.sessions[i], s.phase)
            .catch(() => s);
        else if (
          !s.reconciled &&
          job.endedAt &&
          Date.now() - job.endedAt.getTime() >= 45000
        ) {
          const bill = await provider
            .charges(job.sessions[i], s.phase, true)
            .catch(() => undefined);
          if (bill?.reconciled) job.meter.sessions[i] = bill;
        }
      }
      await db
        .update(jobs)
        .set({
          meter: job.meter,
          ...(!job.meter.incomplete &&
          job.meter.sessions.every((s) => s.stopped)
            ? { leaseUntil: null }
            : {}),
        })
        .where(and(eq(jobs.id, job.id), isNull(jobs.lease)));
    }
  }
  function start() {
    let busy = false,
      last = 0;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if (Date.now() - last > 60000) {
          last = Date.now();
          await recover();
        }
        while (running.size < config.concurrency) {
          const job = await claim();
          if (!job) break;
          const work = processJob(job)
            .catch(() => console.error("Cloud job interrupted"))
            .finally(() => running.delete(work));
          running.add(work);
        }
      } catch {
        console.error("Cloud worker unavailable");
      } finally {
        busy = false;
      }
    }, 2000);
    return () => clearInterval(timer);
  }
  return { claim, processJob, recover, start };
}

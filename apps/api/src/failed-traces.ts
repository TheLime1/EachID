import { and, desc, eq, sql } from "drizzle-orm";
import type { Phase } from "@eachid/contracts/browser";
import type { AccountState } from "./cloud-provider";
import { browserJobs as jobs, workspaces } from "./schema";
import type { Database } from "./types";

// Only worker-defined labels belong here. No page text, URLs, values, exception
// messages, provider payloads, credentials or browser session identifiers.
type Event = {
  phase: Phase;
  event: "Worker started" | "Browser requested" | "Browser allocated" | "Browser connected"
    | "Browser stopped" | "Shutdown pending" | "Navigation" | "Document response"
    | "Form response" | "Signup link" | "Agreement" | "Birthday" | "Verification required"
    | "Verification message matched" | "Verification entered" | "Verification confirmed" | "Verification email declined"
    | "No unique verification message" | "Verification response missing" | "Verification response unconfirmed" | "Verification response"
    | "Controls" | "Model input" | "Model decision" | "Field filled" | "Signup form"
    | "Submit requested" | "Click completed" | "Worker failed" | "Browser error"
    | "CAPTCHA required" | "Account navigation";
  state?: AccountState;
  controls?: string[];
  action?: string;
  step?: number;
  status?: number;
  result?: "handled" | "disabled" | "private" | "unsupported" | "filled" | "match"
    | "mismatch" | "missing password" | "timeout" | "aborted" | "provider" | "task" | "unexpected"
    | "accepted" | "rejected" | "unknown";
};
export type BrowserTrace = {
  instructions?: string;
  model?: string;
  events: (Event & { at: string })[];
  omitted?: number;
};
type Job = typeof jobs.$inferSelect;
export function record(job: Job, event: Event) {
  const trace = job.meter.trace;
  if (!trace) return;
  // Bound responses from noisy pages. Preserve the initial context and latest failure.
  if (trace.events.length >= 256) {
    trace.events.splice(32, 1);
    trace.omitted = (trace.omitted ?? 0) + 1;
  }
  trace.events.push({ at: new Date().toISOString(), ...event });
}

// Never export arbitrary path segments, which can contain reset tokens or emails.
function destination(target: string) {
  if (!URL.canParse(target)) return null;
  const { origin, pathname } = new URL(target);
  const known = /^\/(?:(?:auth|account|accounts|user|users)\/)?(?:sign-?up|sign-?in|login|register|benchmark)?\/?$/i;
  return origin + (known.test(pathname) ? pathname : "/…");
}

export async function failedTraces(db: Database, owner: string, page: number, id?: string) {
  const size = 15;
  const rows = await db.select({
    id: jobs.id, owner: sql<boolean>`${workspaces.clerkUserId} = ${owner}`,
    mode: jobs.mode, task: jobs.task, phase: jobs.phase, target: jobs.target,
    reason: jobs.reason, createdAt: jobs.createdAt, queuedAt: jobs.queuedAt,
    startedAt: jobs.startedAt, endedAt: jobs.endedAt, retries: jobs.retries,
    timings: jobs.timings, meter: jobs.meter,
  }).from(jobs).innerJoin(workspaces, eq(jobs.workspaceId, workspaces.id))
    .where(and(eq(jobs.status, "failed"), id ? eq(jobs.id, id) : undefined))
    .orderBy(desc(jobs.createdAt), desc(jobs.id)).limit(size + 1).offset((page - 1) * size);
  return {
    page, more: rows.length > size,
    items: rows.slice(0, size).map(({ target, meter, ...row }) => ({
      ...row, target: destination(target), source: meter.source ?? null,
      trace: meter.trace ?? null, calls: meter.calls, sessions: meter.sessions,
      incomplete: !!meter.incomplete,
    })),
  };
}

import { and, eq, gte, lt, sql } from "drizzle-orm";
import { browserJobs as jobs } from "./schema";
import type { Database } from "./types";

export const cloudScope = (workspaceId: string) =>
  and(eq(jobs.workspaceId, workspaceId), eq(jobs.mode, "cloud"));

// Sum each array independently for the operator report.
const part = (
  source: "calls" | "sessions",
  field: "usd" | "browser" | "proxy",
) =>
  sql`coalesce((select sum((r ->> ${field}::text)::numeric)
      from jsonb_array_elements(${jobs.meter} -> ${source}::text) as r), 0)`;
const model = part("calls", "usd"),
  browser = part("sessions", "browser"),
  proxy = part("sessions", "proxy");

export const amounts = { model, browser, proxy };
// Record all usage by the UTC month in which a task actually started.
// Pending and queued tasks have no start time.
export async function monthlyUsage(
  db: Database,
  workspaceId: string,
  now = new Date(),
) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const until = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const [usage] = await db
    .select({
      started: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${jobs.status} = 'success')::int`,
      failed: sql<number>`count(*) filter (where ${jobs.status} = 'failed')::int`,
      cancelled: sql<number>`count(*) filter (where ${jobs.status} = 'cancelled')::int`,
      sessions: sql<number>`coalesce(sum(jsonb_array_length(${jobs.meter}->'sessions')), 0)::int`,
      modelCalls: sql<number>`coalesce(sum(jsonb_array_length(${jobs.meter}->'calls')), 0)::int`,
      pending: sql<boolean>`coalesce(bool_or(${jobs.status} in ('running','success') and (${jobs.endedAt} is null
      or ${jobs.meter}->>'incomplete' = 'true'
      or ${jobs.meter}->'sessions' @> '[{"pending":true}]'::jsonb)), false)`,
    })
    .from(jobs)
    .where(
      and(
        cloudScope(workspaceId),
        gte(jobs.startedAt, from),
        lt(jobs.startedAt, until),
      ),
    );
  return {
    from: from.toISOString(),
    until: until.toISOString(),
    ...usage,
  };
}

export function validMonth(value: string) {
  return (
    /^20[2-9]\d-(0[1-9]|1[0-2])$/.test(value) &&
    value <= new Date().toISOString().slice(0, 7)
  );
}
export async function dailySessions(
  db: Database,
  workspace: string,
  from: Date,
  until: Date,
) {
  const day = sql<string>`to_char(${jobs.startedAt} at time zone 'UTC','YYYY-MM-DD')`;
  const rows = await db
    .select({
      date: day,
      sessions: sql<number>`sum(jsonb_array_length(${jobs.meter}->'sessions'))::int`
    })
    .from(jobs)
    .where(
      and(
        cloudScope(workspace),
        gte(jobs.startedAt, from),
        lt(jobs.startedAt, until),
      ),
    )
    .groupBy(day)
    .orderBy(day);
  return rows;
}

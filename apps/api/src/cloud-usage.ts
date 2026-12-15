import { and, eq, gte, lt, sql } from "drizzle-orm";
import { monthlyCloudCredits } from "@eachid/contracts/browser";
import { browserJobs as jobs } from "./schema";
import type { Database } from "./types";

export const cloudScope = (workspaceId: string) =>
  and(eq(jobs.workspaceId, workspaceId), eq(jobs.mode, "cloud"));

// Record all usage by the UTC month in which a task actually started.
// Pending and queued tasks have no startedAt and consume no credits.
export async function monthlyUsage(
  db: Database,
  workspaceId: string,
  now = new Date(),
) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const until = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  // Sum each array independently, then round once per task, matching credits().
  const part = (
    source: "calls" | "sessions",
    field: "usd" | "browser" | "proxy" | "mb",
  ) =>
    sql`coalesce((select sum((r ->> ${field}::text)::numeric)
      from jsonb_array_elements(${jobs.meter} -> ${source}::text) as r), 0)`;
  const model = part("calls", "usd"),
    browser = part("sessions", "browser"),
    proxy = part("sessions", "proxy");
  const [usage] = await db
    .select({
      started: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${jobs.status} = 'success')::int`,
      failed: sql<number>`count(*) filter (where ${jobs.status} = 'failed')::int`,
      cancelled: sql<number>`count(*) filter (where ${jobs.status} = 'cancelled')::int`,
      sessions: sql<number>`coalesce(sum(jsonb_array_length(${jobs.meter}->'sessions')), 0)::int`,
      modelCalls: sql<number>`coalesce(sum(jsonb_array_length(${jobs.meter}->'calls')), 0)::int`,
      model: sql`coalesce(sum(${model}), 0)`.mapWith(Number),
      browser: sql`coalesce(sum(${browser}), 0)`.mapWith(Number),
      proxy: sql`coalesce(sum(${proxy}), 0)`.mapWith(Number),
      proxyMb: sql`coalesce(sum(${part("sessions", "mb")}), 0)`.mapWith(Number),
      credits:
        sql`coalesce(sum(case when ${jobs.meter}->>'creditsWaived' = 'true' then 0
      else ceil(round(${model} + ${browser} + ${proxy}, 10) * 100) end), 0)`.mapWith(
          Number,
        ),
      pending: sql<boolean>`coalesce(bool_or(${jobs.endedAt} is null
      or ${jobs.meter}->>'incomplete' = 'true'
      or ${jobs.meter}->'sessions' @> '[{"pending":true}]'::jsonb), false)`,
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
    total: usage.model + usage.browser + usage.proxy,
  };
}

// Only one slot per personal workspace can be claimed across replicas.
// The worker rechecks the balance after claiming it, before provider calls.
export async function depleted(
  db: Database,
  workspaceId: string,
  at = new Date(),
) {
  return (
    (await monthlyUsage(db, workspaceId, at)).credits >= monthlyCloudCredits
  );
}
export const creditsExhausted =
  "Cloud credits used up. Your balance resets on the first day of the next UTC month.";

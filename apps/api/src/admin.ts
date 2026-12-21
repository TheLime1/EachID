import { Hono } from "hono";
import { and, eq, gte, isNotNull, lt, sql, desc } from "drizzle-orm";
import { z } from "zod";
import { browserJobs as jobs, workspaces as w } from "./schema";
import { amounts, validMonth } from "./cloud-usage";
import type { Database, AppEnv } from "./types";
import type { Billing } from "./whop";
import { failedTraces } from "./failed-traces";

export type Directory = (
  users: string[],
) => Promise<Map<string, string | null>>;
export function adminRoutes(
  db: Database,
  owner: string | undefined,
  billing?: Billing,
  directory?: Directory,
) {
  const api = new Hono<
    AppEnv & { Bindings: { session: { userId: string }; mcp?: boolean } }
  >();
  api.use("*", async (c, next) => {
    if (
      !owner ||
      c.env.mcp ||
      owner !== c.env.session.userId
    )
      return c.json({ error: "Not found" }, 404);
    await next();
  });
  api.get("/failed-traces", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const args = z.strictObject({
      page: z.coerce.number().int().min(1).max(1000000).default(1),
      id: z.uuid().optional(),
    }).safeParse(c.req.query());
    if (!args.success) return c.json({ error: "Invalid trace filter" }, 400);
    return c.json(await failedTraces(db, c.env.session.userId, args.data.page, args.data.id));
  });
  return api.get("/report", async (c) => {
    const args = z
      .object({
        month: z.string().refine(validMonth).optional(),
        page: z.coerce.number().int().min(1).max(1000000).default(1),
        view: z.enum(["users", "money"]).default("users"),
      })
      .safeParse(c.req.query());
    if (!args.success) return c.json({ error: "Invalid report filters" }, 400);
    const { page, month, view } = args.data;
    const from = month ? new Date(month + "-01T00:00:00Z") : null;
    const end = from
      ? new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))
      : null;
    const runs = and(
      eq(jobs.workspaceId, w.id),
      eq(jobs.mode, "cloud"),
      isNotNull(jobs.startedAt),
      from ? gte(jobs.startedAt, from) : undefined,
      end ? lt(jobs.startedAt, end) : undefined,
    );
    const sum = (term: typeof amounts.browser) =>
      sql`coalesce(sum(${term}),0)`.mapWith(Number);
    const fields = {
      model: sum(amounts.model),
      browser: sum(amounts.browser),
      proxy: sum(amounts.proxy),
      tasks: sql<number>`count(${jobs.id})::int`,
      pending: sql<number>`count(${jobs.id}) filter(where ${jobs.endedAt} is null or ${jobs.meter}->>'incomplete'='true'
       or ${jobs.meter}->'sessions' @> '[{"pending":true}]'::jsonb)::int`,
    };
    const paid = await billing?.subscribers?.().catch(() => null);
    const [count] = await db
      .select({
        users: sql<number>`count(*)::int`,
        linked: sql<number>`count(${w.whopUserId})::int`,
      })
      .from(w);
    if (view === "money") {
      const [amount] = await db
        .select(fields)
        .from(w)
        .leftJoin(jobs, runs);
      return c.json({ ...count, ...amount, paying: paid?.size ?? null });
    }
    const size = 25;
    const rows = await db
      .select({ ...fields, user: w.clerkUserId, buyer: w.whopUserId })
      .from(w)
      .leftJoin(jobs, runs)
      .groupBy(w.id)
      .orderBy(
        desc(
          sql`coalesce(sum(${amounts.model}+${amounts.proxy}+${amounts.browser}),0)`,
        ),
        w.id,
      )
      .limit(size)
      .offset((page - 1) * size);
    const emails = rows.length
      ? await directory?.(rows.map((r) => r.user)).catch(() => null)
      : null;
    return c.json({
      total: count.users,
      page,
      size,
      items: rows.map(({ buyer, user, ...usage }) => ({
        ...usage,
        user,
        email: emails?.get(user) ?? null,
        owner: user === owner,
        plan: !buyer
          ? "Unlinked"
          : !paid
            ? "Unknown"
            : paid.has(buyer)
              ? "Paid"
              : "Inactive",
      })),
    });
  });
}

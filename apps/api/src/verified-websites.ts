import { and, count, countDistinct, desc, eq, gte, isNotNull, notInArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { parse } from "tldts";
import { z } from "zod";
import { readJson } from "./request";
import { browserJobs as jobs, vaultEntries as vault, websiteVotes as votes, workspaces } from "./schema";
import type { AppEnv, Database } from "./types";

// A tenant's signup must neither publish its hostname nor certify the
// hosting provider. Only accept a public registrable domain or its www alias.
const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function publicDomain(input: string) {
  if (!hostname.test(input) || input.length > 253 || input.endsWith(".onion")) return null;
  const result = parse(input, { allowPrivateDomains: true });
  if (!result.isIcann || result.isPrivate || !result.domain ||
      (result.subdomain && result.subdomain !== "www")) return null;
  return result.domain;
}

const voteInput = z.strictObject({
  domain: z.string().trim().max(253).toLowerCase().transform(publicDomain).pipe(z.string()),
});
const search = z.strictObject({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  size: z.coerce.number().int().min(1).max(50).default(20),
  q: z.string().trim().max(253).toLowerCase().default(""),
});
function filters(query: Record<string, string>) {
  const result = search.safeParse(query);
  if (!result.success) throw new HTTPException(400, { message: "Invalid website filters" });
  return result.data;
}

// This is the only source of badges. A saved login, inventory registration,
// client-reported success or vote alone cannot add a site to the directory.
function confirmed(db: Database, ownerId?: string) {
  return db.select({
    domain: vault.serviceKey,
    admin: sql<boolean>`bool_or(${workspaces.clerkUserId} = ${ownerId ?? null})`.as("admin"),
  }).from(jobs)
    .innerJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    .innerJoin(vault, and(eq(vault.id, jobs.vaultId), eq(vault.workspaceId, jobs.workspaceId),
      eq(vault.identityId, jobs.identityId)))
    .where(and(
      eq(jobs.mode, "cloud"), eq(jobs.task, "signup"), eq(jobs.status, "success"),
      eq(jobs.phase, "complete"), isNotNull(jobs.vaultId), isNotNull(jobs.endedAt),
      sql`${jobs.meter}->'websiteTaskVersion' = '1'::jsonb`,
      sql`${jobs.target} like 'https://%' and
        regexp_replace(lower(split_part(${jobs.target}, '/', 3)), '^www[.]', '') = ${vault.serviceKey}`,
    ))
    .groupBy(vault.serviceKey).as("confirmed");
}

export async function verifiedWebsites(db: Database, ownerId: string | undefined, query: Record<string, string>) {
  const { q, page, size } = filters(query);
  const sites = confirmed(db, ownerId);
  const rows = await db.select().from(sites)
    .where(q ? sql`strpos(${sites.domain}, ${q}) > 0` : undefined)
    .orderBy(desc(sites.admin), sites.domain);
  // Check the public suffix list before computing counts or slicing pages.
  const items = rows.flatMap(({ domain, admin }) => domain && publicDomain(domain) === domain
    ? [{ domain, verifiedBy: admin ? "admin" : "community" }] : []);
  return { page, size, total: items.length, items: items.slice((page - 1) * size, page * size) };
}

export function websiteVoteRoutes(db: Database) {
  const api = new Hono<AppEnv & { Bindings: { mcp?: boolean } }>();
  api.use("*", async (c, next) => {
    if (c.env.mcp) return c.notFound();
    await next();
  });
  api.get("/", async (c) => {
    const { q, page, size } = filters(c.req.query());
    const workspace = c.get("workspaceId");
    const sites = confirmed(db);
    const where = and(
      notInArray(votes.domain, db.select({ domain: sites.domain }).from(sites)),
      q ? sql`strpos(${votes.domain}, ${q}) > 0` : undefined,
    );
    const [items, [totals]] = await Promise.all([
      db.select({
        domain: votes.domain, votes: count(),
        voted: sql<boolean>`bool_or(${votes.workspaceId} = ${workspace})`,
      }).from(votes).where(where).groupBy(votes.domain)
        .orderBy(desc(count()), votes.domain).limit(size).offset((page - 1) * size),
      db.select({ total: countDistinct(votes.domain) }).from(votes).where(where),
    ]);
    return c.json({ page, size, total: totals.total, items });
  });
  api.post("/", async (c) => {
    const { domain } = await readJson(c.req.raw, voteInput);
    const workspace = c.get("workspaceId");
    const result = await db.transaction(async tx => {
      // Serialize the rolling quota for concurrent tabs and keep existing
      // votes idempotent even when the quota is full.
      await tx.select({ id: workspaces.id }).from(workspaces)
        .where(eq(workspaces.id, workspace)).for("update");
      const sites = confirmed(tx);
      const [supported] = await tx.select().from(sites).where(eq(sites.domain, domain)).limit(1);
      if (supported) throw new HTTPException(409, { message: "This website is already verified." });
      const [existing] = await tx.select({ domain: votes.domain }).from(votes)
        .where(and(eq(votes.workspaceId, workspace), eq(votes.domain, domain)));
      if (!existing) {
        const [recent] = await tx.select({ total: count() }).from(votes).where(and(
          eq(votes.workspaceId, workspace), gte(votes.createdAt, sql`now() - interval '24 hours'`),
        ));
        if (recent.total >= 20)
          throw new HTTPException(429, { message: "You can vote for 20 new websites per 24 hours." });
        await tx.insert(votes).values({ workspaceId: workspace, domain }).onConflictDoNothing();
      }
      const [row] = await tx.select({ votes: count() }).from(votes).where(eq(votes.domain, domain));
      return { domain, votes: row.votes, voted: true };
    });
    return c.json(result);
  });
  return api;
}

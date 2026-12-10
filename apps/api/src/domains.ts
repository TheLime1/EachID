import { randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";
import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { domains } from "./schema";
import type { AppEnv, Database } from "./types";

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const challengePrefix = "_eachid.";
export const managedDomain = "inbox.eachid.dev";

export function normalizeDomain(input: string): string | null {
  const value = input.trim().replace(/\.$/, "");
  if (!/^[\p{L}\p{M}\p{N}.\-]+$/u.test(value)) return null;
  const name = domainToASCII(value).toLowerCase();
  const labels = name.split(".");
  if (name.length + challengePrefix.length > 253 || labels.length < 2 ||
      !labels.every((part) => label.test(part)) || /^\d+$/.test(labels.at(-1)!)) {
    return null;
  }
  return name;
}

function domainView(row: typeof domains.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    verifiedAt: row.verifiedAt,
    verification: {
      type: "TXT" as const,
      name: challengePrefix + row.name,
      value: "eachid-verification=" + row.challenge,
    },
  };
}

const dnsResponse = z.object({
  Status: z.number().int(),
  TC: z.boolean().optional(),
  Answer: z.array(z.object({ name: z.string(), type: z.number(), data: z.string() })).optional(),
});

type Resolver = (url: URL, init: RequestInit) => Promise<Response>;

export async function hasOwnershipProof(
  record: { name: string; value: string },
  resolve: Resolver = fetch,
): Promise<boolean> {
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", record.name);
  url.searchParams.set("type", "TXT");
  const res = await resolve(url, {
    headers: { Accept: "application/dns-json" },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!res.ok) throw new Error("DNS resolver unavailable");
  const data = dnsResponse.parse(await res.json());
  if (data.TC) throw new Error("Incomplete DNS response");
  if (data.Status === 3) return false; // NXDOMAIN
  if (data.Status !== 0) throw new Error("DNS resolution failed");
  return (data.Answer ?? []).some((answer) => {
    if (answer.type !== 16 || answer.name.toLowerCase().replace(/\.$/, "") !== record.name) return false;
    // The resolver may return a TXT record as multiple quoted character strings.
    const text = /^(?:"[^"\\]*"\s*)+$/.test(answer.data)
      ? Array.from(answer.data.matchAll(/"([^"]*)"/g), (part) => part[1]).join("")
      : answer.data;
    return text === record.value;
  });
}

function uniqueConflict(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return ("code" in error && error.code === "23505") || uniqueConflict(error.cause);
}

export function domainRoutes(db: Database, resolve: Resolver = fetch) {
  const app = new Hono<AppEnv>();
  app.get("/", async (c) => {
    const rows = await db.select().from(domains)
      .where(eq(domains.workspaceId, c.get("workspaceId"))).orderBy(asc(domains.name));
    return c.json(rows.map(domainView));
  });

  app.post("/", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const body = z.object({ name: z.string().max(1024) }).strict()
      .safeParse(await c.req.json().catch(() => null));
    const name = body.success && normalizeDomain(body.data.name);
    if (!name) return c.json({ error: "Provide a valid domain name" }, 400);
    if (name === managedDomain) return c.json({ error: "Reserved managed inbox domain" }, 422);
    const workspaceId = c.get("workspaceId");
    const [created] = await db.insert(domains).values({
      workspaceId, name, challenge: randomBytes(32).toString("base64url"),
    }).onConflictDoNothing({ target: [domains.workspaceId, domains.name] }).returning();
    if (created) return c.json(domainView(created), 201);
    const [existing] = await db.select().from(domains)
      .where(and(eq(domains.workspaceId, workspaceId), eq(domains.name, name)));
    if (!existing) return c.json({ error: "Domain changed; retry registration" }, 409);
    return c.json(domainView(existing));
  });

  app.post("/:id/verify", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid domain ID" }, 400);
    const owned = and(eq(domains.workspaceId, c.get("workspaceId")), eq(domains.id, id.data));
    const [row] = await db.select().from(domains).where(owned);
    if (!row) return c.json({ error: "Domain not found" }, 404);
    if (row.name === managedDomain) return c.json({ error: "Reserved managed inbox domain" }, 422);
    let proven: boolean;
    try {
      proven = await hasOwnershipProof(domainView(row).verification, resolve);
    } catch {
      return c.json({ error: "DNS resolver unavailable; retry verification" }, 503);
    }
    if (!proven) {
      if (row.verifiedAt) await db.update(domains).set({ verifiedAt: null }).where(owned);
      return c.json({ error: "The expected TXT record was not found" }, 409);
    }
    try {
      const [verified] = await db.update(domains)
        .set({ verifiedAt: new Date() }).where(owned).returning();
      if (!verified) return c.json({ error: "Domain not found" }, 404);
      return c.json(domainView(verified));
    } catch (error) {
      if (uniqueConflict(error)) return c.json({ error: "Domain already claimed" }, 409);
      throw error;
    }
  });
  return app;
}

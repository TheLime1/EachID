import { readJson } from "./request";
import { randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";
import { and, asc, count, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { reverificationError } from "@clerk/backend/internal";
import { Hono } from "hono";
import { z } from "zod";
import { sharedDomain } from "@eachid/contracts";
import { domains, identities } from "./schema";
import { cloudflareApproval, finishApproval } from "./cloudflare-dns";
import type { AppEnv, Database } from "./types";

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const challengePrefix = "_eachid.";
export const managedDomain = "inbox.eachid.dev";
const reserved = (name: string) => name === managedDomain || name === sharedDomain || name.endsWith("." + sharedDomain);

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
    firstVerifiedAt: row.firstVerifiedAt,
    lastCheckedAt: row.lastCheckedAt,
    nextCheckAt: row.nextCheckAt,
    verifiedAt: row.verifiedAt,
    routingVerifiedAt: row.routingVerifiedAt,
    verification: {
      type: "TXT" as const,
      name: challengePrefix + row.name,
      value: "eachid-verification=" + row.challenge,
    },
  };
}

const dnsAnswer = z.object({ name: z.string(), type: z.number(), data: z.string() });
const dnsResponse = z.object({
  Status: z.number().int(),
  TC: z.boolean().optional(),
  Answer: z.array(dnsAnswer).optional(),
  Authority: z.array(dnsAnswer).optional(),
});

type Resolver = (url: URL, init: RequestInit) => Promise<Response>;

async function lookup(name: string, type: string, resolve: Resolver) {
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", name);
  url.searchParams.set("type", type);
  const res = await resolve(url, {
    headers: { Accept: "application/dns-json" },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!res.ok) throw new Error("DNS resolver unavailable");
  const data = dnsResponse.parse(await res.json());
  if (data.TC) throw new Error("Incomplete DNS response");
  if (data.Status !== 0 && data.Status !== 3) throw new Error("DNS resolution failed");
  return data;
}

function txtValue(data: string) {
  // DNS TXT values may span several character strings.
  return /^(?:"[^"\\]*"\s*)+$/.test(data)
    ? Array.from(data.matchAll(/"([^"]*)"/g), (part) => part[1]).join("")
    : data;
}

export async function hasOwnershipProof(
  record: { name: string; value: string },
  resolve: Resolver = fetch,
): Promise<boolean> {
  const data = await lookup(record.name, "TXT", resolve);
  if (data.Status === 3) return false;
  return (data.Answer ?? []).some((answer) => {
    if (answer.type !== 16 || answer.name.toLowerCase().replace(/\.$/, "") !== record.name) return false;
    return txtValue(answer.data) === record.value;
  });
}

const exchanges = ["mx1.forwardemail.net", "mx2.forwardemail.net"];
type MailDomain = Pick<typeof domains.$inferSelect, "name" | "routeKey">;

// This public routing key identifies the verified domain. Only the SMTP envelope
// carries the mailbox name, so Bcc and multi-recipient deliveries remain distinct.
export function routeValue(row: MailDomain) {
  return `forward-email=/^([a-z0-9._-]+)$/:agent+${row.routeKey}-$1@${managedDomain}`;
}

export async function checkRouting(row: MailDomain, resolve: Resolver = fetch) {
  const [mx, txt] = await Promise.all(["MX", "TXT"].map(type => lookup(row.name, type, resolve)));
  const answers = (data: typeof mx, type: number) => (data.Status === 0 ? data.Answer ?? [] : [])
    .filter(a => a.type === type && a.name.toLowerCase().replace(/\.$/, "") === row.name)
    .map(a => a.data);
  const entries = answers(mx, 15).map(v => v.toLowerCase().replace(/\.$/, ""));
  const currentMx = entries.map(v => v.replace(/^\d+\s+/, "") || ".");
  const matchedMx = exchanges.filter(host => entries.includes("0 " + host));
  const rules = answers(txt, 16).map(txtValue).filter(v => /^forward-email(?:-site-verification)?=/i.test(v));
  const rulePresent = rules.includes(routeValue(row));
  const conflict = entries.some(v => !exchanges.some(host => v === "0 " + host)) || rules.some(v => v !== routeValue(row));
  const ready = !conflict && matchedMx.length === exchanges.length && rulePresent;
  return { currentMx, matchedMx, rulePresent, status: conflict ? "conflict" : ready ? "ready" : "pending" } as const;
}

function dnsProvider(zone: string | null, nameservers: string[]) {
  const allMatch = (pattern: RegExp) => nameservers.length > 0 && nameservers.every((ns) => pattern.test(ns));
  if (zone && allMatch(/^(?:dns|pdns|freedns)\d+\.registrar-servers\.com$/))
    return { name: "Namecheap", settingsUrl: `https://ap.www.namecheap.com/domains/domaincontrolpanel/${zone}/advancedns` };
  if (zone && allMatch(/^[a-z0-9-]+\.ns\.cloudflare\.com$/))
    return { name: "Cloudflare", settingsUrl: `https://dash.cloudflare.com/?to=/:account/${zone}/dns/records` };
  if (zone && allMatch(/^ns\d+\.domaincontrol\.com$/))
    return { name: "GoDaddy", settingsUrl: `https://dcc.godaddy.com/manage/${zone}/dns` };
  if (allMatch(/^ns-\d+\.awsdns-\d+\.(?:org|co\.uk|com|net)$/))
    return { name: "Amazon Route 53", settingsUrl: "https://console.aws.amazon.com/route53/v2/hostedzones" };
  return { name: "DNS provider", settingsUrl: null };
}

export async function domainSetup(row: typeof domains.$inferSelect, configured = false, resolve: Resolver = fetch) {
  const proof = domainView(row).verification;
  let zone: string | null = null;
  let nameservers: string[] = [];
  try {
    // A negative answer for a new TXT owner includes the enclosing authoritative SOA.
    const soa = await lookup(proof.name, "SOA", resolve);
    const candidate = [...(soa.Answer ?? []), ...(soa.Authority ?? [])]
      .filter((answer) => answer.type === 6)
      .map((answer) => normalizeDomain(answer.name))
      .find((name) => name && (row.name === name || row.name.endsWith("." + name)));
    if (candidate) {
      const ns = await lookup(candidate, "NS", resolve);
      nameservers = [...new Set((ns.Answer ?? [])
        .filter((answer) => answer.type === 2 && normalizeDomain(answer.name) === candidate)
        .map((answer) => normalizeDomain(answer.data))
        .filter((name): name is string => name !== null))].sort();
      if (nameservers.length) zone = candidate;
    }
  } catch {
    // The absolute TXT name still works when the public resolver is temporarily unavailable.
  }
  const host = zone ? proof.name.slice(0, -(zone.length + 1)) : null;
  const mailHost = zone === row.name ? "@" : zone ? row.name.slice(0, -(zone.length + 1)) : row.name;
  const [present, routing] = await Promise.all([
    hasOwnershipProof(proof, resolve).catch(() => null),
    checkRouting(row, resolve).catch(() => null),
  ]);
  const status = routing?.status ?? "unavailable";
  return {
    zone, nameservers, provider: dnsProvider(zone, nameservers),
    record: { ...proof, host, ttl: "Automatic" as const, present },
    automatic: configured && Boolean(zone) && !row.verifiedAt,
    routing: {
      status, currentMx: routing?.currentMx ?? [],
      records: [
        { type: "TXT" as const, host: mailHost, name: row.name, value: routeValue(row), present: routing?.rulePresent ?? null },
        ...exchanges.map(value => ({
          type: "MX" as const, host: mailHost, name: row.name, value, priority: 0,
          present: routing?.matchedMx.includes(value) ?? null,
        })),
      ],
      message: {
        ready: "Mail records match. Verify DNS to activate all inboxes.",
        conflict: "Review the existing MX priorities and forwarding rules before changing mail delivery. Use a dedicated subdomain to keep existing mail separate.",
        pending: "Publish the routing TXT and both MX records for this hostname.",
        unavailable: "DNS lookup failed. Retry before making changes.",
      }[status],
    },
  };
}

function canAddRecords(setup: Awaited<ReturnType<typeof domainSetup>>) {
  return setup.provider.name === "Cloudflare" && setup.record.present !== null &&
    setup.routing.status !== "conflict" && setup.routing.status !== "unavailable" &&
    (!setup.record.present || setup.routing.status !== "ready");
}

type Entri = { applicationId: string; secret: string };

export async function createConnectLink(config: Entri, zone: string, record: { host: string; value: string }, send: Resolver = fetch) {
  const { applicationId, secret } = config;
  const dnsRecords = [{ type: "TXT", host: record.host, value: record.value, ttl: 300 }];
  async function post(path: string, body: object, headers: Record<string, string> = {}) {
    const response = await send(new URL(path, "https://api.goentri.com"), {
      method: "POST", headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("DNS setup service unavailable");
    return response.json();
  }
  const { auth_token } = z.object({ auth_token: z.string().min(1) }).parse(await post("/token", {
    applicationId, secret, product: "connect", domain: zone, dnsRecords,
  }));
  const { link } = z.object({
    link: z.string().regex(/^https:\/\/app\.goentri\.com\/share\/[a-zA-Z0-9_-]+$/),
  }).parse(await post("/sharing/connect", {
    applicationId, config: { prefilledDomain: zone, dnsRecords, checkConflicts: true },
  }, { Authorization: `Bearer ${auth_token}`, applicationId }));
  return link;
}

function uniqueConflict(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return ("code" in error && error.code === "23505") || uniqueConflict(error.cause);
}

type DomainRow = typeof domains.$inferSelect;
const minute = 60_000;
const after = (minutes: number) => new Date(Date.now() + minutes * minute);
const claimUntil = () => after(2);

// The initial check is scheduled one minute after creation. A healthy domain
// keeps its original verification date and is checked every six hours.
export function checkDelay(failures: number) {
  return failures === 0 ? 360 : Math.min(2 ** Math.min(11, failures), 1440);
}

async function verifyClaim(db: Database, row: DomainRow, resolve: Resolver) {
  // The lease ends on a manual recheck or disconnection. Never commit a stale
  // answer after another replica changed the domain while DNS was in flight.
  const claim = and(eq(domains.id, row.id), eq(domains.challenge, row.challenge),
    isNull(domains.disconnectedAt), eq(domains.nextCheckAt, row.nextCheckAt));
  let proven: boolean;
  let ready: boolean;
  try {
    proven = await hasOwnershipProof(domainView(row).verification, resolve);
    ready = proven && (await checkRouting(row, resolve)).status === "ready";
  } catch {
    // A resolver outage does not establish that the TXT or MX was removed.
    await db.update(domains).set({ nextCheckAt: after(5) }).where(claim);
    return { status: "unavailable" } as const;
  }
  const now = new Date();
  const failures = ready ? 0 : Math.min(row.checkFailures + 1, 11);
  try {
    const [updated] = await db.update(domains).set({
      firstVerifiedAt: row.firstVerifiedAt ?? row.verifiedAt ?? (proven ? now : null),
      verifiedAt: proven ? row.verifiedAt ?? now : null,
      routingVerifiedAt: ready ? row.routingVerifiedAt ?? now : null,
      lastCheckedAt: now,
      checkFailures: failures,
      nextCheckAt: after(checkDelay(failures)),
    }).where(claim).returning();
    if (!updated) return { status: "changed" } as const;
    return { status: "checked", domain: updated } as const;
  } catch (e) {
    if (!uniqueConflict(e)) throw e;
    await db.update(domains).set({ lastCheckedAt: now, nextCheckAt: after(60) }).where(claim);
    return { status: "claimed" } as const;
  }
}

export async function checkDueDomains(db: Database, resolve: Resolver) {
  // Claim a bounded batch across all replicas. DNS requests run outside the
  // transaction, so a slow resolver never holds a lock on an inbound mailbox.
  const batch = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: domains.id }).from(domains)
      .where(and(isNull(domains.disconnectedAt), lte(domains.nextCheckAt, sql`now()`)))
      .orderBy(asc(domains.nextCheckAt), asc(domains.id))
      .limit(8).for("update", { skipLocked: true });
    if (!rows.length) return [];
    return tx.update(domains).set({ nextCheckAt: claimUntil() })
      .where(inArray(domains.id, rows.map(r => r.id))).returning();
  });
  await Promise.all(batch.map(async (row) => {
    if (reserved(row.name)) {
      await db.update(domains).set({ nextCheckAt: after(1440) }).where(eq(domains.id, row.id));
      return;
    }
    await verifyClaim(db, row, resolve);
  }));
  return batch.length;
}

export function startDomainMonitor(db: Database, resolve: Resolver) {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await checkDueDomains(db, resolve);
    } catch {
      console.error("EachID scheduled DNS check failed");
    } finally {
      running = false;
    }
  }
  void tick();
  const timer = setInterval(tick, 10_000);
  timer.unref();
  return () => clearInterval(timer);
}

export function domainRoutes(db: Database, resolve: Resolver = fetch, entri?: Entri, dnsKey?: CryptoKey) {
  const app = new Hono<AppEnv>();
  app.get("/", async (c) => {
    const rows = await db.select({
      domain: domains,
      mailboxCount: count(identities.id),
    }).from(domains)
      .leftJoin(identities, and(
        eq(identities.workspaceId, domains.workspaceId),
        eq(identities.domainId, domains.id),
      ))
      .where(and(eq(domains.workspaceId, c.get("workspaceId")), isNull(domains.disconnectedAt)))
      .groupBy(domains.id)
      .orderBy(asc(domains.name));
    return c.json(rows.map(({ domain, mailboxCount }) => ({
      ...domainView(domain), mailboxCount,
    })));
  });

  app.delete("/:id", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid domain ID" }, 400);
    const workspace = c.get("workspaceId");
    const owned = and(eq(domains.workspaceId, workspace), eq(domains.id, id.data), isNull(domains.disconnectedAt));
    const body = z.strictObject({ confirmDomain: z.string().max(253) })
      .safeParse(await c.req.json().catch(() => null));
    const result = await db.transaction(async (tx) => {
      // Lock before checking dependencies so simultaneous mailbox creation cannot
      // slip between the check and removal. Never cascade into mail.
      const [row] = await tx.select().from(domains).where(owned).for("update");
      if (!row) return "missing";
      if (reserved(row.name)) return "managed";
      const [used] = await tx.select({ id: identities.id }).from(identities)
        .where(eq(identities.domainId, row.id)).limit(1);
      if (row.verifiedAt || row.firstVerifiedAt || used) {
        if (!body.success || body.data.confirmDomain !== row.name) return "confirm";
        if (!c.get("domainVerified")) return "reverify";
      }
      if (used) {
        // Disconnect delivery and preserve all existing inboxes, messages and
        // account links. Old DNS or an in-flight verification cannot reactivate it.
        await tx.update(domains).set({
          firstVerifiedAt: row.firstVerifiedAt ?? row.verifiedAt ?? row.createdAt,
          disconnectedAt: new Date(), verifiedAt: null, routingVerifiedAt: null,
          challenge: randomBytes(32).toString("base64url"),
          routeKey: randomBytes(8).toString("hex"),
        }).where(owned);
        return "removed";
      }
      await tx.delete(domains).where(owned);
      return "removed";
    });
    if (result === "missing") return c.json({ error: "Domain not found" }, 404);
    if (result === "managed") return c.json({ error: "The reserved inbox domain cannot be removed." }, 409);
    if (result === "confirm") return c.json({ error: "Confirm the exact domain name before disconnecting." }, 409);
    if (result === "reverify") return c.json(reverificationError({ level: "multi_factor", afterMinutes: 1 }), 403);
    return c.body(null, 204);
  });

  app.post("/", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const body = await readJson(c.req.raw, z.strictObject({ name: z.string().max(1024) }));
    const name = normalizeDomain(body.name);
    if (!name) return c.json({ error: "Provide a valid domain name" }, 400);
    if (reserved(name)) return c.json({ error: "Reserved managed inbox domain" }, 422);
    const workspaceId = c.get("workspaceId");
    const [created] = await db.insert(domains).values({
      workspaceId, name, challenge: randomBytes(32).toString("base64url"),
    }).onConflictDoNothing({ target: [domains.workspaceId, domains.name] }).returning();
    if (created) return c.json(domainView(created), 201);
    const sameDomain = and(eq(domains.workspaceId, workspaceId), eq(domains.name, name));
    const [restored] = await db.update(domains).set({
      disconnectedAt: null, lastCheckedAt: null, checkFailures: 0, nextCheckAt: after(1),
    }).where(and(sameDomain, isNotNull(domains.disconnectedAt))).returning();
    if (restored) return c.json(domainView(restored));
    const [existing] = await db.select().from(domains)
      .where(and(sameDomain, isNull(domains.disconnectedAt)));
    if (!existing) return c.json({ error: "Domain changed; retry the connection" }, 409);
    return c.json(domainView(existing));
  });

  app.post("/:id/verify", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid domain ID" }, 400);
    const owned = and(eq(domains.workspaceId, c.get("workspaceId")), eq(domains.id, id.data), isNull(domains.disconnectedAt));
    const [row] = await db.update(domains).set({ nextCheckAt: claimUntil() }).where(owned).returning();
    if (!row) return c.json({ error: "Domain not found" }, 404);
    if (reserved(row.name)) return c.json({ error: "Reserved managed inbox domain" }, 422);
    const result = await verifyClaim(db, row, resolve);
    if (result.status === "unavailable")
      return c.json({ error: "DNS resolver unavailable; retry verification" }, 503);
    if (result.status === "claimed") return c.json({ error: "Domain already claimed" }, 409);
    if (result.status === "changed") return c.json({ error: "Domain changed; retry verification" }, 409);
    if (!result.domain.verifiedAt)
      return c.json({ error: "The expected TXT record was not found" }, 409);
    return c.json(domainView(result.domain));
  });

  async function workspaceDomain(workspaceId: string, id: string) {
    const [row] = await db.select().from(domains)
      .where(and(eq(domains.workspaceId, workspaceId), eq(domains.id, id), isNull(domains.disconnectedAt)));
    return row;
  }
  app.get("/:id/setup", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid domain ID" }, 400);
    const row = await workspaceDomain(c.get("workspaceId"), id.data);
    if (!row) return c.json({ error: "Domain not found" }, 404);
    const setup = await domainSetup(row, Boolean(entri), resolve);
    const assistedRouting = Boolean(dnsKey && c.get("isPersonal") && c.get("isAdmin") && canAddRecords(setup));
    // Older dashboard builds still read the original capability field.
    return c.json({ ...setup, assistedRouting, cloudflare: assistedRouting });
  });
  // Browser approval is only available to the signed-in owner. No MCP delegate
  // receives the PKCE transaction or Cloudflare credentials.
  app.post("/:id/cloudflare/:step", async (c) => {
    if (!dnsKey || !c.get("isPersonal") || !c.get("isAdmin")) return c.json({ error: "Use your personal workspace" }, 403);
    const id = z.uuid().safeParse(c.req.param("id"));
    const step = c.req.param("step");
    if (!id.success || !["start", "finish"].includes(step)) return c.json({ error: "Invalid DNS request" }, 400);
    const row = await workspaceDomain(c.get("workspaceId"), id.data);
    if (!row) return c.json({ error: "Domain not found" }, 404);
    if (reserved(row.name)) return c.json({ error: "Reserved managed inbox domain" }, 409);
    const setup = await domainSetup(row, false, resolve);
    if (!setup.zone || setup.provider.name !== "Cloudflare")
      return c.json({ error: "Could not confirm Cloudflare as your DNS provider. Check the records below." }, 409);
    // Bind consent to the exact server-generated records, excluding transient DNS observations.
    const records = [setup.record, ...setup.routing.records].map(r => ({
      name: r.name, type: r.type, value: r.value, priority: "priority" in r ? r.priority : undefined,
    }));
    const claim = { id: row.id, workspaceId: row.workspaceId, zone: setup.zone, records };
    if (step === "start") {
      // Older pages only disclosed an ownership TXT. Require the updated consent screen.
      const intent = await c.req.json().catch(() => null);
      if (intent?.setup !== "ownership-and-mail")
        return c.json({ error: "Refresh Domains to review the ownership and mail setup." }, 409);
      if (!canAddRecords(setup)) return c.json({ error: "Check DNS again and review the records before continuing." }, 409);
      return c.json(await cloudflareApproval(dnsKey, claim));
    }
    const result = await finishApproval(dnsKey, claim, await c.req.json().catch(() => null));
    if (!result.valid) return c.json({ error: "This approval is invalid or expired. Start again." }, 400);
    return c.json(result);
  });
  app.post("/:id/connect", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid domain ID" }, 400);
    const row = await workspaceDomain(c.get("workspaceId"), id.data);
    if (!row) return c.json({ error: "Domain not found" }, 404);
    if (row.verifiedAt) return c.json({ error: "Domain already verified" }, 409);
    if (reserved(row.name)) return c.json({ error: "Reserved managed inbox domain" }, 422);
    if (!entri) return c.json({ error: "Automatic DNS setup unavailable. Use the manual TXT record." }, 503);
    const { zone, record } = await domainSetup(row, true, resolve);
    if (!zone || !record.host) return c.json({ error: "DNS zone unknown. Use the manual TXT record." }, 409);
    try {
      const url = await createConnectLink(entri, zone, { host: record.host, value: record.value });
      c.header("Cache-Control", "no-store");
      return c.json({ url });
    } catch {
      return c.json({ error: "Automatic DNS setup unavailable. Use the manual TXT record." }, 503);
    }
  });
  return app;
}

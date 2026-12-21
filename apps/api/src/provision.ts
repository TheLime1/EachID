import { and, eq, isNotNull, inArray, isNull, like, notInArray, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { accountService, mailboxMaxLength, sharedDomain, suggestIcon } from "@eachid/contracts";
import type { provision } from "@eachid/contracts/browser";
import type { z } from "zod";
import { browserJobs, workspaces, domains, identities, inboxBatches, inventory, vaultEntries } from "./schema";
import type { Database } from "./types";

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
async function choices(db: Database, id: string, prefix: string | null) {
  const rows = await db
    .select({ id: domains.id, name: domains.name })
    .from(domains)
    .where(
      and(
        eq(domains.workspaceId, id),
        isNull(domains.disconnectedAt),
        isNotNull(domains.verifiedAt),
        isNotNull(domains.routingVerifiedAt),
      ),
    )
    .for("share");
  return new Map<string, string | null>([
    ...rows.map((r) => [r.name, r.id] as const),
    ...(prefix ? [[sharedDomain, null] as const] : []),
  ]);
}
export async function preferences(
  db: Database,
  id: string,
  prefix: string | null,
  settings?: { domain?: string | null; automatic: boolean },
) {
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .for("update");
    const eligible = await choices(tx, id, prefix);
    if (settings) {
      await tx
        .update(workspaces)
        .set({ automaticInbox: settings.automatic })
        .where(eq(workspaces.id, id));
    }
    return {
      prefix,
      domains: [...eligible.keys()],
      domain: null,
      automatic: settings?.automatic ?? owner.automaticInbox,
    };
  });
}

function serviceKey(service: string) {
  return accountService(service)?.key ?? service.trim().toLowerCase();
}

async function reusable(
  db: Database,
  workspace: string,
  eligible: Map<string, string | null>,
  { service, domain, count }: z.output<typeof provision>,
) {
  const key = serviceKey(service);
  // A batch reserves a mailbox for this service before the agent saves a
  // login. The workspace lock serializes competing requests and retries.
  const batches = await db
    .select({ request: inboxBatches.request, results: inboxBatches.results })
    .from(inboxBatches)
    .where(eq(inboxBatches.workspaceId, workspace));
  const reserved = new Set<string>();
  for (const batch of batches) {
    if (serviceKey(JSON.parse(batch.request).service) !== key) continue;
    for (const result of batch.results) if (result.id) reserved.add(result.id);
  }
  const hosts = domain ? [domain] : [...eligible.keys()];
  const custom = hosts.flatMap((host) => {
    const id = eligible.get(host);
    return id ? [id] : [];
  });
  const candidates = await db
    .select({ mailbox: identities })
    .from(identities)
    .leftJoin(inventory, and(
      eq(inventory.workspaceId, workspace),
      eq(inventory.identityId, identities.id),
      eq(inventory.serviceKey, key),
    ))
    .leftJoin(vaultEntries, and(
      eq(vaultEntries.workspaceId, workspace),
      eq(vaultEntries.identityId, identities.id),
      eq(vaultEntries.serviceKey, key),
    ))
    .leftJoin(browserJobs, and(
      eq(browserJobs.workspaceId, workspace),
      eq(browserJobs.identityId, identities.id),
      inArray(browserJobs.status, ["pending", "queued", "running", "paused"]),
    ))
    .where(and(
      eq(identities.workspaceId, workspace),
      eq(identities.isForwarding, false),
      or(
        inArray(identities.domainId, custom),
        hosts.includes(sharedDomain)
          ? and(isNull(identities.domainId), like(identities.email, "%@" + sharedDomain))
          : undefined,
      ),
      notInArray(identities.id, [...reserved]),
      isNull(inventory.id),
      isNull(vaultEntries.id),
      isNull(browserJobs.id),
    ))
    .orderBy(identities.email)
    .limit(count);
  return candidates.map(({ mailbox }) => mailbox);
}

export async function allocate(
  db: Database,
  id: string,
  prefix: string | null,
  input: z.output<typeof provision>,
) {
  const {
    service,
    count,
    domain,
    names,
    addresses,
    idempotencyKey: key,
  } = input;
  if (
    (names && names.length !== count) ||
    (addresses && addresses.length !== count)
  )
    throw new HTTPException(400, {
      message: "Supply one name or address per inbox",
    });
  const request = JSON.stringify(input);
  return db.transaction(async (tx) => {
    // Serialize numbering only within this workspace. Manual inserts still compete via unique indexes.
    const [owner] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .for("update");
    const [saved] = await tx
      .select()
      .from(inboxBatches)
      .where(and(eq(inboxBatches.workspaceId, id), eq(inboxBatches.key, key)));
    if (saved) {
      if (saved.request !== request)
        throw new HTTPException(409, {
          message: "Idempotency-Key was used for a different mailbox request",
        });
      const rows = await tx
        .select()
        .from(identities)
        .where(
          and(
            eq(identities.workspaceId, id),
            inArray(
              identities.id,
              saved.results.flatMap((r) => (r.id ? [r.id] : [])),
            ),
          ),
        );
      return {
        results: saved.results.map(
          (r) =>
            rows.find((row) => row.id === r.id) ?? {
              error: r.error ?? "Mailbox unavailable",
            },
        ),
      };
    }
    const eligible = await choices(tx, id, prefix);
    const selected =
      domain ??
      (eligible.has(sharedDomain)
        ? sharedDomain
        : eligible.size === 1
          ? [...eligible.keys()][0]
          : undefined);
    if (!eligible.size)
      return {
        needs: "connect_domain",
        url: "https://eachid.dev/workspace?view=Domains",
      };
    if (domain && !eligible.has(domain))
      throw new HTTPException(422, { message: "Choose an active domain" });
    const results: (typeof identities.$inferSelect | { error: string })[] =
      !names && !addresses && input.reuse !== false
        ? await reusable(tx, id, eligible, input)
        : [];
    if (results.length < count) {
      if (!addresses && !selected)
        return { needs: "choose_domain", domains: [...eligible.keys()], prefix };
      if (!owner.automaticInbox && !names && !addresses)
        return { needs: "explicit_names" };
    }
    // Avoid reattempting every earlier ordinal on every allocation.
    const taken = new Set(
      results.length < count && !names && !addresses
        ? (
            await tx
              .select({ email: identities.email })
              .from(identities)
              .where(eq(identities.workspaceId, id))
          ).map((row) => row.email)
        : [],
    );
    let number = 0;
    for (let i = results.length; i < count; i++) {
      const exact = addresses?.[i],
        host = exact?.split("@")[1] ?? selected!;
      const domainId = eligible.get(host);
      if (domainId === undefined || (domain && host !== domain)) {
        results.push({ error: "Choose an active domain" });
        continue;
      }
      const start = host === sharedDomain ? prefix + "." : "";
      const max = Math.min(
        mailboxMaxLength(start ? prefix! : undefined),
        254 - host.length - start.length - 1,
      );
      const base = slug(names?.[i] ?? service) || "agent";
      if (max < 2) {
        results.push({ error: "Domain is too long" });
        continue;
      }
      for (;;) {
        const suffix = names || exact ? "" : String(++number);
        const local = exact
          ? exact.split("@")[0].slice(start.length)
          : base.slice(0, max - suffix.length) + suffix;
        if (
          (exact && !exact.startsWith(start)) ||
          local.length > max ||
          suffix.length >= max ||
          !/^[a-z0-9_-]+(?:[.][a-z0-9_-]+)*$/.test(local)
        ) {
          results.push({ error: "Invalid mailbox name or prefix" });
          break;
        }
        if (host === sharedDomain && local === "forward") {
          results.push({ error: "Address already in use" });
          break;
        }
        if (taken.has(start + local + "@" + host)) continue;
        const name = names?.[i] ?? (exact ? local : service + " " + suffix);
        const [row] = await tx
          .insert(identities)
          .values({
            workspaceId: id,
            domainId,
            email: start + local + "@" + host,
            name,
            agent: name,
            icon: input.icon ?? suggestIcon(name + " " + service),
          })
          .onConflictDoNothing()
          .returning();
        if (row) {
          results.push(row);
          break;
        }
        if (names || exact) {
          results.push({ error: "Address already in use" });
          break;
        }
      }
    }
    await tx.insert(inboxBatches).values({
      workspaceId: id,
      key,
      request,
      results: results.map((r) => ("id" in r ? { id: r.id } : r)),
    });
    return { results };
  });
}

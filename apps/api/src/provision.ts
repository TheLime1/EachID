import { and, eq, isNotNull, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { mailboxMaxLength, sharedDomain, suggestIcon } from "@eachid/contracts";
import type { provision } from "@eachid/contracts/browser";
import type { z } from "zod";
import { workspaces, domains, identities, inboxBatches } from "./schema";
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
  settings?: { domain: string | null; automatic: boolean },
) {
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .for("update");
    const eligible = await choices(tx, id, prefix);
    if (settings) {
      if (settings.domain !== null && !eligible.has(settings.domain))
        throw new HTTPException(422, { message: "Choose an active domain" });
      await tx
        .update(workspaces)
        .set({
          defaultDomain: settings.domain,
          automaticInbox: settings.automatic,
        })
        .where(eq(workspaces.id, id));
    }
    const domain = settings ? settings.domain : owner.defaultDomain;
    return {
      prefix,
      domains: [...eligible.keys()],
      domain: domain && eligible.has(domain) ? domain : null,
      automatic: settings?.automatic ?? owner.automaticInbox,
    };
  });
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
          message: "Idempotency-Key was used for a different agent request",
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
              error: r.error ?? "This agent was retired",
            },
        ),
      };
    }
    const eligible = await choices(tx, id, prefix);
    const selected =
      domain ??
      (owner.defaultDomain && eligible.has(owner.defaultDomain)
        ? owner.defaultDomain
        : eligible.size === 1
          ? [...eligible.keys()][0]
          : undefined);
    if (!eligible.size)
      return {
        needs: "connect_domain",
        url: "https://eachid.dev/workspace?view=Domains",
      };
    if (!addresses && !selected)
      return { needs: "choose_domain", domains: [...eligible.keys()], prefix };
    if (!owner.automaticInbox && !names && !addresses)
      return { needs: "explicit_names" };
    if (domain && !eligible.has(domain))
      throw new HTTPException(422, { message: "Choose an active domain" });
    if (input.remember && domain)
      await tx
        .update(workspaces)
        .set({ defaultDomain: domain })
        .where(eq(workspaces.id, id));
    const results = [];
    // Avoid reattempting every earlier ordinal on every allocation.
    const taken = new Set(
      !names && !addresses
        ? (
            await tx
              .select({ email: identities.email })
              .from(identities)
              .where(eq(identities.workspaceId, id))
          ).map((row) => row.email)
        : [],
    );
    let number = 0;
    for (let i = 0; i < count; i++) {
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

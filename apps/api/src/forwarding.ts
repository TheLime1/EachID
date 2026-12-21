import { readJson as read } from "./request";
import { accountService, sharedDomain } from "@eachid/contracts";
import { and, eq, or, gte, isNull, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { forwardingSources as sources, inventory, identities, messages } from "./schema";
import type { AppEnv, Database } from "./types";

const email = z.email().max(254).toLowerCase().refine(value => !value.endsWith("@" + sharedDomain));
const source = z.strictObject({ email, services: z.array(z.string().max(2048)).max(100) });

export function forwardMailbox(workspaceId: string, prefix: string) {
  return {
    workspaceId, email: prefix + ".forward@" + sharedDomain, isForwarding: true,
    name: "Forward", agent: "Forward", icon: "inbox",
  };
}

export function forwardingRoutes<E extends AppEnv & { Bindings: { mcp?: boolean } }>(
  db: Database, prefix: (c: Context<E>) => Promise<string | null>,
) {
  const app = new Hono<E>();
  async function mailbox(c: Context<E>) {
    if (c.req.method !== "GET" && c.env.mcp)
      throw new HTTPException(403, { message: "Owner session required" });
    const assigned = await prefix(c);
    if (!assigned) throw new HTTPException(422, { message: "Connect GitHub to enable forwarding" });
    return forwardMailbox(c.get("workspaceId"), assigned);
  }
  // A reserved prefix can outlive its Forward inbox. Never reactivate it on a read.
  async function destination(c: Context<E>) {
    const { workspaceId, email } = await mailbox(c);
    const [row] = await db.select({ email: identities.email }).from(identities).where(
      and(eq(identities.workspaceId, workspaceId), eq(identities.isForwarding, true), eq(identities.email, email)),
    );
    if (!row && c.req.method !== "GET")
      throw new HTTPException(409, { message: "Enable forwarding first" });
    return row?.email ?? null;
  }
  const owned = (id: string, address: string) =>
    and(eq(sources.workspaceId, id), eq(sources.email, address));

  app.post("/enable", async (c) => {
    const row = await mailbox(c);
    await read(c.req.raw, z.strictObject({}));
    await db.insert(identities).values(row).onConflictDoNothing();
    return c.json({ destination: await destination(c) });
  });

  app.get("/", async (c) => {
    const target = await destination(c);
    if (!target) return c.json({ destination: null, sources: [] });
    const list = await db
      .select({
        email: sources.email,
        provider: sources.provider,
        services: sources.services,
        testedAt: sources.testedAt,
      })
      .from(sources)
      .where(eq(sources.workspaceId, c.get("workspaceId")))
      .orderBy(sources.email);
    const rows = list.map(({ testedAt, ...source }) => ({ ...source, testedAt: testedAt ?? undefined }));
    const key = accountService(c.req.query("service") ?? "")?.key;
    const accounts = key
      ? await db
          .select({ login: inventory.loginEmail })
          .from(inventory)
          .innerJoin(identities, eq(identities.id, inventory.identityId))
          .where(
            and(
              eq(inventory.workspaceId, c.get("workspaceId")),
              eq(identities.isForwarding, true),
              eq(inventory.serviceKey, key),
            ),
          )
          .limit(2)
      : [];
    const login = accounts[0]?.login;
    const vaultLogin =
      accounts.length === 1 && login && z.email().safeParse(login).success ? login : undefined;
    return c.json({
      destination: target,
      sources: rows,
      vaultLogin,
      multipleAccounts: accounts.length > 1 || undefined,
    });
  });

  // A fresh subject tests delivery without opening mail or inferring source ownership.
  app.post("/test", async (c) => {
    await destination(c);
    const { email: address, check } = await read(
      c.req.raw,
      z.strictObject({ email, check: z.boolean() }),
    );
    const workspace = c.get("workspaceId");
    const where = owned(workspace, address);
    if (!check) {
      const [test] = await db
        .update(sources)
        .set({ testId: crypto.randomUUID(), testStartedAt: sql`now()` })
        .where(where)
        .returning({ id: sources.testId });
      if (!test) throw new HTTPException(404, { message: "Save this address first" });
      return c.json({ subject: "EachID test " + test.id });
    }
    const [test] = await db.select().from(sources).where(where);
    if (!test?.testId || !test.testStartedAt || Date.now() - test.testStartedAt.getTime() > 900000)
      throw new HTTPException(409, { message: "Start a new delivery test" });
    const [match] = await db
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(identities, eq(identities.id, messages.identityId))
      .where(
        and(
          eq(identities.workspaceId, workspace),
          eq(identities.isForwarding, true),
          gte(messages.ingestedAt, test.testStartedAt),
          or(isNull(messages.originalRecipient), eq(messages.originalRecipient, address)),
          eq(messages.subject, "EachID test " + test.testId),
        ),
      )
      .limit(1);
    if (!match) return c.json({ received: false });
    const [saved] = await db
      .update(sources)
      .set({ testedAt: sql`now()`, testId: null, testStartedAt: null })
      .where(and(where, eq(sources.testId, test.testId)))
      .returning({ at: sources.testedAt });
    return c.json({ received: !!saved });
  });

  app.post("/sources", async (c) => {
    await destination(c);
    const workspaceId = c.get("workspaceId");
    const input = await read(c.req.raw, source);
    const services = [
      ...new Set(
        input.services.map((value) => {
          const host = accountService(value)?.key;
          if (!host?.includes(".")) throw new HTTPException(422, { message: "Enter a website hostname" });
          return host;
        }),
      ),
    ];
    // Each source owns its own website list. Several sources can receive
    // messages for the same service through one protected destination.
    const [saved] = await db
      .insert(sources)
      .values({ workspaceId, email: input.email, services })
      .onConflictDoUpdate({ target: [sources.workspaceId, sources.email], set: { services } })
      .returning({ email: sources.email, provider: sources.provider, services: sources.services });
    return c.json(saved);
  });

  app.delete("/sources", async c => {
    await destination(c);
    const input = await read(c.req.raw, z.strictObject({ email }));
    const [removed] = await db.delete(sources).where(owned(c.get("workspaceId"), input.email)).returning();
    if (!removed) throw new HTTPException(404, { message: "Address not found" });
    return c.body(null, 204);
  });

  return app;
}

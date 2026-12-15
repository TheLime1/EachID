import { accountService, sharedDomain } from "@eachid/contracts";
import { and, eq, lt, gt, or } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { finishOutlook, outlookDigest, startOutlook, type OutlookConfig } from "./outlook";
import { forwardingSources as sources, outlookStates as states, inboxPrefixes,inventory,identities } from "./schema";
import type { AppEnv, Database } from "./types";

const email = z.email().max(254).toLowerCase().refine(value => !value.endsWith("@" + sharedDomain));
const source = z.strictObject({ email, services: z.array(z.string().max(2048)).max(100) });
const start = z.strictObject({ disconnect: email.optional() });
const finish = z.strictObject({
  state: z.string().regex(/^eachid-outlook-[\w-]{43}$/),
  code: z.string().min(1).max(8192),
});
type Read = <S extends z.ZodType>(request: Request, schema: S) => Promise<z.output<S>>;

export function forwardingRoutes<E extends AppEnv & { Bindings: { mcp?: boolean } }>(
  db: Database, read: Read, prefix: (c: Context<E>) => Promise<string | null>, outlook?: OutlookConfig,
) {
  const app = new Hono<E>();
  async function destination(c: Context<E>) {
    if (!c.get("isPersonal") || (c.env.mcp && c.req.method !== "GET"))
      throw new HTTPException(403, { message: "Use your personal workspace" });
    const assigned = await prefix(c);
    if (!assigned) throw new HTTPException(422, { message: "Connect GitHub to enable forwarding" });
    return assigned + ".forward@" + sharedDomain;
  }
  const owned = (id: string, address: string) =>
    and(eq(sources.workspaceId, id), eq(sources.email, address));

  app.get("/", async c => {
    const target = await destination(c);
    const rows = await db.select({ email: sources.email, provider: sources.provider, services: sources.services })
      .from(sources).where(eq(sources.workspaceId, c.get("workspaceId"))).orderBy(sources.email);
    const key=accountService(c.req.query("service")??"")?.key;
    const [match]=key?await db.select({login:inventory.username}).from(inventory).innerJoin(identities,eq(identities.id,inventory.identityId)).where(and(eq(inventory.workspaceId,c.get("workspaceId")),eq(identities.isForwarding,true),eq(inventory.serviceKey,key))):[];
    const vaultLogin=match?.login && z.email().safeParse(match.login).success ? match.login : undefined;
    return c.json({ destination: target, outlookEnabled: Boolean(outlook), sources: rows,vaultLogin });
  });

  app.post("/sources", async c => {
    await destination(c);
    const workspaceId = c.get("workspaceId");
    const input = await read(c.req.raw, source);
    const services = [...new Set(input.services.map(value => {
      const host = accountService(value)?.key;
      if (!host?.includes(".")) throw new HTTPException(422, { message: "Enter a website hostname" });
      return host;
    }))];
    const saved = await db.transaction(async tx => {
      // Serialize assignments per workspace so concurrent edits can't map a host twice.
      await tx.select().from(inboxPrefixes).where(eq(inboxPrefixes.workspaceId, workspaceId)).for("update");
      const others = await tx.select().from(sources).where(eq(sources.workspaceId, workspaceId));
      if (others.some(row => row.email !== input.email && row.services.some(host => services.includes(host))))
        throw new HTTPException(409, { message: "Remove this website from the other address first" });
      const [row] = await tx.insert(sources).values({ workspaceId, email: input.email, services })
        .onConflictDoUpdate({ target: [sources.workspaceId, sources.email], set: { services } })
        .returning({ email: sources.email, provider: sources.provider, services: sources.services });
      return row;
    });
    return c.json(saved);
  });

  app.delete("/sources", async c => {
    await destination(c);
    const input = await read(c.req.raw, z.strictObject({ email }));
    const [removed] = await db.delete(sources).where(and(
      owned(c.get("workspaceId"), input.email), eq(sources.provider, "manual"),
    )).returning();
    if (!removed) throw new HTTPException(409, { message: "Only manual addresses can be removed here" });
    return c.body(null, 204);
  });

  app.post("/outlook/start", async c => {
    const target = await destination(c);
    if (!outlook) throw new HTTPException(503, { message: "Outlook forwarding is unavailable" });
    const workspaceId = c.get("workspaceId");
    const { disconnect } = await read(c.req.raw, start);
    if (disconnect) {
      const [linked] = await db.select().from(sources).where(owned(workspaceId, disconnect));
      if (linked?.provider !== "outlook") throw new HTTPException(404, { message: "Outlook connection not found" });
    }
    const { url, digest, expiresAt } = startOutlook(outlook, { workspaceId, destination: target, disconnect });
    await db.transaction(async tx => {
      await tx.select().from(inboxPrefixes).where(eq(inboxPrefixes.workspaceId, workspaceId)).for("update");
      await tx.delete(states).where(or(eq(states.workspaceId, workspaceId), lt(states.expiresAt, new Date())));
      await tx.insert(states).values({ workspaceId, digest, expiresAt, disconnect });
    });
    return c.json({ url });
  });

  app.post("/outlook/finish", async c => {
    const target = await destination(c);
    if (!outlook) throw new HTTPException(503, { message: "Outlook forwarding is unavailable" });
    const workspaceId = c.get("workspaceId");
    const input = await read(c.req.raw, finish);
    // Consume once, before contacting Microsoft, even if token exchange fails.
    const [pending] = await db.delete(states).where(and(eq(states.workspaceId, workspaceId),
      eq(states.digest, outlookDigest(input.state)), gt(states.expiresAt, new Date()))).returning();
    if (!pending) throw new HTTPException(400, { message: "Invalid or expired Outlook request. Start again." });
    const result = await finishOutlook(outlook, {
      workspaceId, destination: target, disconnect: pending.disconnect ?? undefined,
    }, input);
    if (result.connected) {
      await db.insert(sources).values({ workspaceId, email: result.email, provider: "outlook" })
        .onConflictDoUpdate({ target: [sources.workspaceId, sources.email], set: { provider: "outlook" } });
    } else {
      await db.delete(sources).where(and(owned(workspaceId, result.email), eq(sources.provider, "outlook")));
    }
    return c.json(result);
  });
  return app;
}

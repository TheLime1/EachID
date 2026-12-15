import { readJson } from "./request";
import { randomBytes, createHmac } from "node:crypto";
import { resolve4 } from "node:dns/promises";
import { isIP } from "node:net";
import { request } from "node:https";
import { and, eq, desc, gt, isNull, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { decryptValue, encryptValue } from "./crypto";
import {
  activities,
  deliveries,
  identities,
  messages,
  webhooks,
  workspaces,
} from "./schema";
import type { AppEnv, Database } from "./types";

// Accept a DNS hostname and pin the actual connection to a validated public IPv4.
// No redirects, credentials, nonstandard ports, link-local or reserved networks.
export function publicAddress(ip: string) {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    isIP(ip) === 4 &&
    a > 0 &&
    a < 224 &&
    ![10, 127].includes(a) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}
function endpoint(value: string) {
  const u = URL.parse(value);
  if (
    !u ||
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    u.hash ||
    !z.hostname().safeParse(u.hostname).success ||
    !u.hostname.includes(".") ||
    isIP(u.hostname)
  )
    return null;
  return u;
}
const testInterval = 15;

export function webhookRoutes(
  db: Database,
  kek: CryptoKey,
  send: typeof post = post,
) {
  const api = new Hono<AppEnv & { Bindings: { mcp?: boolean } }>();
  api.use("*", async (c, next) => {
    if (!c.get("isPersonal") || !c.get("isAdmin") || c.env.mcp)
      return c.json({ error: "Personal workspace required" }, 403);
    return next();
  });
  api.get("/", async (c) => {
    // Fetch the last attempt in the same snapshot, regardless of webhook count.
    const last = db
      .select({
        attempts: deliveries.attempts,
        delivered: deliveries.delivered,
        nextAt: deliveries.nextAt,
        createdAt: deliveries.createdAt,
      })
      .from(deliveries)
      .where(eq(deliveries.webhookId, webhooks.id))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(1)
      .as("last_attempt");
    const hooks = await db
      .select({
        id: webhooks.id,
        host: webhooks.host,
        identityId: webhooks.identityId,
        email: identities.email,
        createdAt: webhooks.createdAt,
        last: {
          attempts: last.attempts,
          delivered: last.delivered,
          nextAt: last.nextAt,
          createdAt: last.createdAt,
        },
      })
      .from(webhooks)
      .leftJoinLateral(last, sql`true`)
      .leftJoin(
        identities,
        and(
          eq(identities.id, webhooks.identityId),
          eq(identities.workspaceId, webhooks.workspaceId),
        ),
      )
      .where(eq(webhooks.workspaceId, c.get("workspaceId")));
    return c.json(hooks);
  });
  api.post("/", async (c) => {
    const parsed = await readJson(
      c.req.raw,
      z.strictObject({
        url: z.string().max(2048),
        identityId: z.uuid().optional(),
      }),
    );
    const url = endpoint(parsed.url);
    if (!url)
      return c.json(
        {
          error:
            "Use an HTTPS hostname on port 443 without credentials or a fragment.",
        },
        400,
      );
    const { identityId } = parsed,
      workspaceId = c.get("workspaceId");
    if (identityId) {
      const [row] = await db
        .select({ id: identities.id })
        .from(identities)
        .where(
          and(
            eq(identities.workspaceId, workspaceId),
            eq(identities.id, identityId),
          ),
        );
      if (!row) return c.json({ error: "Mailbox not found" }, 404);
      c.set("activityIds", [identityId]);
    }
    const id = crypto.randomUUID(),
      secret = randomBytes(32).toString("base64url");
    const encrypted = await encryptValue(
      kek,
      workspaceId,
      id,
      JSON.stringify({ url: url.href, secret }),
      "webhook",
    );
    const created = await db.transaction(async (tx) => {
      await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for("update");
      if (
        (
          await tx
            .select({ id: webhooks.id })
            .from(webhooks)
            .where(eq(webhooks.workspaceId, workspaceId))
            .limit(5)
        ).length >= 5
      )
        return false;
      await tx
        .insert(webhooks)
        .values({
          id,
          workspaceId,
          identityId,
          host: url.hostname,
          ...encrypted,
        });
      return true;
    });
    if (!created)
      return c.json(
        {
          error:
            "Remove a webhook before adding another. Limit of five per workspace.",
        },
        409,
      );
    return c.json(
      { id, host: url.hostname, identityId: identityId ?? null, secret },
      201,
    );
  });
  api.post("/:id/test", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid webhook" }, 400);
    const workspaceId = c.get("workspaceId");
    // Reserve a test in History under a short per-workspace lock. Every replica
    // sees this reservation before any outbound I/O, including on failed tests.
    const attempt = await db.transaction(async (tx) => {
      await tx.select({ id: workspaces.id }).from(workspaces)
        .where(eq(workspaces.id, workspaceId)).for("update");
      const [hook] = await tx.select().from(webhooks)
        .where(and(eq(webhooks.workspaceId, workspaceId), eq(webhooks.id, id.data)));
      if (!hook) return "missing";
      const [recent] = await tx.select({ id: activities.id }).from(activities)
        .where(and(
          eq(activities.workspaceId, workspaceId),
          eq(activities.action, "test_webhook"),
          gt(activities.createdAt, sql`now() - ${testInterval} * interval '1 second'`),
        )).limit(1);
      if (recent) return "limited";
      const [event] = await tx.insert(activities).values({
        workspaceId, identityId: hook.identityId, action: "test_webhook",
        success: false, createdAt: sql`clock_timestamp()`,
      }).returning({ id: activities.id, createdAt: activities.createdAt });
      return { hook, event };
    });
    if (attempt === "missing") return c.json({ error: "Webhook not found" }, 404);
    if (attempt === "limited") {
      c.header("Retry-After", String(testInterval));
      return c.json({ error: "Wait 15 seconds between webhook tests in this workspace." }, 429);
    }
    const { hook, event } = attempt;
    const delivered = await sendEvent(kek, hook, {
      id: event.id, type: "webhook.test", createdAt: event.createdAt,
    }, send);
    if (!delivered)
      return c.json({ error: "Test failed. Check your HTTPS endpoint and make sure it responds with a 2xx status." }, 502);
    await db.update(activities).set({ success: true }).where(eq(activities.id, event.id));
    return c.json({ id: event.id, delivered: true });
  });
  api.delete("/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "Invalid webhook" }, 400);
    const [row] = await db
      .delete(webhooks)
      .where(
        and(
          eq(webhooks.workspaceId, c.get("workspaceId")),
          eq(webhooks.id, id.data),
        ),
      )
      .returning({ id: webhooks.id });
    return row
      ? c.body(null, 204)
      : c.json({ error: "Webhook not found" }, 404);
  });
  return api;
}
export async function enqueueMail(
  tx: Pick<Database, "select" | "insert">,
  workspaceId: string,
  identityId: string,
  messageId: string,
) {
  const hooks = await tx
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(
      and(
        eq(webhooks.workspaceId, workspaceId),
        or(isNull(webhooks.identityId), eq(webhooks.identityId, identityId)),
      ),
    );
  if (hooks.length)
    await tx
      .insert(deliveries)
      .values(hooks.map(({ id }) => ({ webhookId: id, messageId })))
      .onConflictDoNothing();
}

async function post(url: URL, body: string, headers: Record<string, string>) {
  // Resolution and the HTTPS request share a single deadline.
  const signal = AbortSignal.timeout(6000);
  const addresses = await Promise.race([
    resolve4(url.hostname),
    new Promise<string[]>(resolve =>
      signal.addEventListener("abort", () => resolve([]), { once: true }),
    ),
  ]);
  if (!addresses.length || !addresses.every(publicAddress)) return false;
  return new Promise<boolean>((resolve, reject) => {
    const req = request(
      {
        method: "POST",
        hostname: addresses[0],
        servername: url.hostname,
        agent: false,
        path: url.pathname + url.search,
        headers: {
          ...headers,
          Host: url.hostname,
          "Content-Type": "application/json",
        },
        signal,
      },
      (res) => {
        resolve(
          !!res.statusCode && res.statusCode >= 200 && res.statusCode < 300,
        );
        res.destroy();
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

type WebhookEvent =
  | { id: string; type: "webhook.test"; createdAt: Date }
  | { id: string; type: "message.received"; identityId: string; messageId: string; receivedAt: Date };

async function sendEvent(
  kek: CryptoKey,
  hook: typeof webhooks.$inferSelect,
  event: WebhookEvent,
  send: typeof post,
) {
  try {
    const { url, secret } = JSON.parse(await decryptValue(kek, hook, "webhook"));
    const dest = endpoint(url);
    if (!dest || dest.hostname !== hook.host) return false;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify(event);
    const signature = createHmac("sha256", secret)
      .update(timestamp + "." + body)
      .digest("hex");
    return await send(dest, body, {
      "EachID-Timestamp": timestamp,
      "EachID-Signature": "sha256=" + signature,
    });
  } catch {
    // Never forward destination URLs, secrets or receiver responses.
    return false;
  }
}

export async function deliverNext(
  db: Database,
  kek: CryptoKey,
  send: typeof post = post,
) {
  const item = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deliveries)
      .where(lte(deliveries.nextAt, new Date()))
      .orderBy(deliveries.nextAt)
      .limit(1)
      .for("update", { skipLocked: true });
    if (!row) return;
    const [claimed] = await tx
      .update(deliveries)
      .set({
        attempts: row.attempts + 1,
        nextAt: sql`now() + interval '2 minutes'`,
      })
      .where(eq(deliveries.id, row.id))
      .returning();
    return claimed;
  });
  if (!item) return false;
  const [target] = await db
    .select({
      hook: webhooks,
      identityId: messages.identityId,
      receivedAt: messages.receivedAt,
    })
    .from(webhooks)
    .innerJoin(messages, eq(messages.id, item.messageId))
    .innerJoin(
      identities,
      and(
        eq(identities.id, messages.identityId),
        eq(identities.workspaceId, webhooks.workspaceId),
      ),
    )
    .where(eq(webhooks.id, item.webhookId));
  if (!target) return true;
  const delivered = item.attempts <= 5 && await sendEvent(kek, target.hook, {
    id: item.id,
    type: "message.received",
    identityId: target.identityId,
    messageId: item.messageId,
    receivedAt: target.receivedAt,
  }, send);
  const delay = [30, 120, 600, 3600][item.attempts - 1];
  await db
    .update(deliveries)
    .set({
      delivered,
      nextAt: delivered || !delay ? null : new Date(Date.now() + delay * 1000),
    })
    .where(
      and(eq(deliveries.id, item.id), eq(deliveries.attempts, item.attempts)),
    );
  return true;
}
export function startDeliveryWorker(db: Database, kek: CryptoKey) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (let round = 0; round < 10; round++) {
        if (
          !(
            await Promise.all([deliverNext(db, kek), deliverNext(db, kek)])
          ).some(Boolean)
        )
          break;
      }
    } catch {
      console.error("Webhook queue unavailable");
    } finally {
      busy = false;
    }
  }, 3000).unref();
}

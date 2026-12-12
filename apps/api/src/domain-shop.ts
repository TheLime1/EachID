import { randomBytes } from "node:crypto";
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
} from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { decryptValue, encryptValue } from "./crypto";
import { hasOwnershipProof } from "./domains";
import { domainOrders as orders, domains } from "./schema";
import {
  type Billing,
  type Payment,
  type Registrar,
  InvalidRegistrant,
  registrant,
  retailPrice,
} from "./domain-providers";
import { shopTlds } from "@eachid/contracts";
import type { AppEnv, Database } from "./types";

export type Shop = {
  registrar?: Registrar;
  billing?: Billing;
  enabled: boolean;
  checkDns?: typeof hasOwnershipProof;
};
type Order = typeof orders.$inferSelect;
const validLabel = /^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ttl = 30 * 60 * 1000;
function candidates(text: string) {
  const parts = text.trim().toLowerCase().split(".");
  if (!validLabel.test(parts[0]) || parts.length > 2) return [];
  return shopTlds
    .filter((t) => parts.length === 1 || parts[1] === t)
    .map((t) => parts[0] + "." + t);
}
const input = z.strictObject({
  domain: z.string().max(253),
  expectedRetailCents: z.number().int().positive(),
  acceptTerms: z.literal(true),
  registrant,
});
const allowed = (s: Shop) => Boolean(s.enabled && s.billing && s.registrar);
function view(o: Order) {
  return {
    id: o.id,
    domain: o.domain,
    retailCents: o.retailCents,
    status: o.status,
    checkoutUrl:
      o.status === "awaiting_payment" &&
      Date.now() < o.createdAt.getTime() + ttl
        ? o.checkoutUrl
        : null,
  };
}
function conflict(e: unknown): boolean {
  return (
    e instanceof Error &&
    (("code" in e && e.code === "23505") || conflict(e.cause))
  );
}

export function domainShop(db: Database, kek: CryptoKey, shop: Shop) {
  const api = new Hono<AppEnv>();
  const search = new Hono();
  const webhook = new Hono();
  const fail = (message: string) => new HTTPException(503, { message });
  async function fetchQuotes(names: string[]) {
    if (!shop.registrar)
      throw fail("Domain search is temporarily unavailable");
    try {
      return await shop.registrar.quotes(names);
    } catch {
      throw fail("Domain search is temporarily unavailable");
    }
  }
  async function owned(workspaceId: string, id: string) {
    if (!z.uuid().safeParse(id).success)
      throw new HTTPException(400, { message: "Invalid order ID" });
    const [o] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.workspaceId, workspaceId)));
    if (!o) throw new HTTPException(404, { message: "Order not found" });
    return o;
  }
  async function setStatus(o: Order, status: string, reason: string) {
    const [changed] = await db
      .update(orders)
      .set({ status, reviewReason: reason })
      .where(and(eq(orders.id, o.id), eq(orders.status, o.status)))
      .returning();
    return changed;
  }
  async function refund(o: Order, p: Payment) {
    const complete = (payment: Payment) =>
      payment.fullyRefunded ||
      (payment.total !== null &&
        payment.total > 0 &&
        payment.refunded >= payment.total);
    if (complete(p)) {
      await setStatus(o, "refunded", "Full payment refund confirmed");
      return;
    }
    if (p.disputed || p.refunded < 0 || !p.paid) {
      await setStatus(o, "review_required", "Payment requires provider review");
      return;
    }
    // Whop's refund response is not proof of settlement. A subsequent provider read confirms it.
    await shop.billing!.refund(p.id);
    if (complete(await shop.billing!.payment(p.id)))
      await setStatus(o, "refunded", "Full payment refund confirmed");
  }
  async function attach(o: Order) {
    if (
      !o.contactId ||
      !(await shop.registrar!.matches(o.domain, o.contactId, o.id))
    ) {
      await setStatus(
        o,
        "review_required",
        "Registrar portfolio, contact or renewal settings need verification",
      );
      return;
    }
    const ownedDomain = and(
      eq(domains.name, o.domain),
      eq(domains.workspaceId, o.workspaceId),
    );
    // Commit the challenge before the external write so a lost response can be retried with the same TXT.
    await db
      .insert(domains)
      .values({
        workspaceId: o.workspaceId,
        name: o.domain,
        challenge: randomBytes(32).toString("base64url"),
      })
      .onConflictDoNothing({ target: [domains.workspaceId, domains.name] });
    try {
      await db.transaction(async (tx) => {
        const [pending] = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.id, o.id),
              inArray(orders.status, ["registering", "review_required"]),
            ),
          )
          .for("update");
        if (!pending) return;
        const [claim] = await tx
          .select()
          .from(domains)
          .where(ownedDomain)
          .for("update");
        const [other] = await tx
          .select({ id: domains.id })
          .from(domains)
          .where(
            and(
              eq(domains.name, o.domain),
              ne(domains.workspaceId, o.workspaceId),
              isNotNull(domains.verifiedAt),
            ),
          )
          .limit(1);
        if (
          !claim ||
          other ||
          !(await shop.registrar!.publishProof(
            o.domain,
            o.contactId!,
            o.id,
            claim.challenge,
          ))
        ) {
          await tx
            .update(orders)
            .set({
              status: "review_required",
              reviewReason: "DNS ownership could not be confirmed",
            })
            .where(eq(orders.id, o.id));
          return;
        }
        await tx
          .update(domains)
          .set({ verifiedAt: new Date() })
          .where(ownedDomain);
        await tx
          .update(orders)
          .set({ status: "registered", reviewReason: null })
          .where(eq(orders.id, o.id));
      });
    } catch (error) {
      if (!conflict(error)) throw error;
      await setStatus(
        o,
        "review_required",
        "A verified workspace claim already exists",
      );
    }
  }

  async function fulfill(o: Order, p: Payment) {
    if (o.status === "refunded" || o.status === "registered") return;
    if (o.status === "refund_required") return refund(o, p);
    if (o.status === "registering" || o.status === "review_required") {
      // Never retry an uncertain purchase. Positive provider evidence is required to attach the domain.
      if (o.lockedDomain && o.contactId && shop.registrar) await attach(o);
      return;
    }
    if (o.status === "preparing" && o.leaseUntil && o.leaseUntil > new Date())
      return;
    if (
      !allowed(shop) ||
      !p.paidAt ||
      !Number.isFinite(Date.parse(p.paidAt)) ||
      Date.parse(p.paidAt) > o.createdAt.getTime() + ttl
    ) {
      const expired = await setStatus(
        o,
        "refund_required",
        "Checkout expired or fulfillment disabled",
      );
      if (expired) await refund(expired, p);
      return;
    }
    const now = new Date();
    let lease: Order | undefined;
    try {
      [lease] = await db
        .update(orders)
        .set({
          status: "preparing",
          lockedDomain: o.domain,
          leaseUntil: new Date(now.getTime() + 120000),
        })
        .where(
          and(
            eq(orders.id, o.id),
            or(
              eq(orders.status, "paid"),
              and(eq(orders.status, "preparing"), lt(orders.leaseUntil, now)),
            ),
          ),
        )
        .returning();
    } catch (error) {
      if (!conflict(error)) throw error;
      const blocked = await setStatus(
        o,
        "refund_required",
        "Domain reserved by another order",
      );
      if (blocked) await refund(blocked, p);
      return;
    }
    if (!lease) return;
    const held = and(
      eq(orders.id, o.id),
      eq(orders.status, "preparing"),
      eq(orders.leaseUntil, lease.leaseUntil!),
    );
    let purchase: Order | undefined;
    try {
      const [elsewhere] = await db
        .select({ id: domains.id })
        .from(domains)
        .where(
          and(
            eq(domains.name, o.domain),
            isNotNull(domains.verifiedAt),
            ne(domains.workspaceId, o.workspaceId),
          ),
        )
        .limit(1);
      if (elsewhere) {
        const [blocked] = await db
          .update(orders)
          .set({
            status: "refund_required",
            lockedDomain: null,
            reviewReason: "Existing verified workspace claim",
          })
          .where(held)
          .returning();
        if (blocked) await refund(blocked, p);
        return;
      }
      let contactId = lease.contactId;
      if (!contactId) {
        const person = registrant.parse(
          JSON.parse(await decryptValue(kek, lease, "registrant")),
        );
        contactId = await shop.registrar!.contact(person);
        await db.update(orders).set({ contactId }).where(held);
      }
      const [quote] = await fetchQuotes([o.domain]);
      if (
        !quote ||
        quote.domain !== o.domain ||
        quote.cost !== o.wholesaleCents
      ) {
        const [unavailable] = await db
          .update(orders)
          .set({
            status: "refund_required",
            lockedDomain: null,
            reviewReason:
              "Exact registration quote changed or domain unavailable",
          })
          .where(held)
          .returning();
        if (unavailable) await refund(unavailable, p);
        return;
      }
      [purchase] = await db
        .update(orders)
        .set({ status: "registering", leaseUntil: null, contactId })
        .where(held)
        .returning();
    } catch (error) {
      if (error instanceof InvalidRegistrant) {
        const [rejected] = await db
          .update(orders)
          .set({
            status: "refund_required",
            lockedDomain: null,
            leaseUntil: null,
            reviewReason: "Registrar rejected contact data",
          })
          .where(held)
          .returning();
        if (rejected) await refund(rejected, p);
        return;
      }
      await db
        .update(orders)
        .set({ status: "paid", leaseUntil: null, lockedDomain: null })
        .where(held);
      throw error;
    }
    if (!purchase) return;
    let charged: number | null = null;
    try {
      charged = await shop.registrar!.register(
        o.domain,
        purchase.contactId!,
        o.id,
      );
    } catch {
      /* ambiguous */
    }
    if (charged !== null)
      await db
        .update(orders)
        .set({ registrarCents: charged })
        .where(eq(orders.id, o.id));
    // The approved residual registrar price risk belongs to EachID. The customer's retail total stays fixed.
    await attach(purchase);
  }

  async function acceptPayment(
    id: string,
    expectedOrder?: string,
  ): Promise<void> {
    if (!shop.billing) throw fail("Domain payments are not configured");
    const p = await shop.billing.payment(id);
    if (
      p.id !== id ||
      !z.uuid().safeParse(p.orderId).success ||
      p.account !== shop.billing.account ||
      p.product !== shop.billing.product ||
      (expectedOrder && p.orderId !== expectedOrder)
    )
      return;
    let [o] = await db.select().from(orders).where(eq(orders.id, p.orderId));
    if (
      !o ||
      !o.checkoutId ||
      p.checkout !== o.checkoutId ||
      !o.variantId ||
      p.variant !== o.variantId
    )
      return;
    if (o.paymentId && o.paymentId !== id) {
      if (p.paid && !p.disputed && p.total && p.refunded < p.total)
        await shop.billing.refund(id);
      return;
    }
    if (o.status === "refund_required") return refund(o, p);
    if (!p.paid || p.disputed || p.refunded !== 0) return;
    if (!o.paymentId) {
      const [bound] = await db
        .update(orders)
        .set({
          paymentId: id,
          status: p.total === o.retailCents ? "paid" : "refund_required",
          reviewReason:
            p.total === o.retailCents
              ? null
              : "Payment total or currency disagrees",
        })
        .where(
          and(
            eq(orders.id, o.id),
            eq(orders.status, "awaiting_payment"),
            isNull(orders.paymentId),
          ),
        )
        .returning();
      if (!bound) return acceptPayment(id, expectedOrder);
      o = bound;
    }
    await fulfill(o, p);
  }
  webhook.post("/webhooks/whop/domain-shop", async (c) => {
    if (!shop.billing)
      return c.json({ error: "Domain payments are not configured" }, 503);
    let id: string | null;
    try {
      id = shop.billing.event(await c.req.text(), c.req.header());
    } catch {
      return c.json({ error: "Invalid webhook signature or event" }, 401);
    }
    if (id) await acceptPayment(id);
    return c.body(null, 204);
  });

  api.use("*", async (c, next) => {
    if (!c.get("isPersonal"))
      return c.json({ error: "Use your personal workspace" }, 403);
    await next();
  });
  // Bound anonymous registrar traffic per instance. Checkout always gets a fresh quote.
  const lookups = new Map<string, { expires: number; quotes: ReturnType<typeof fetchQuotes> }>();
  let inFlight = 0;
  let windowStart = Date.now();
  let remaining = 60;
  search.get("/search", async (c) => {
    c.header("X-Robots-Tag", "noindex");
    const names = candidates(c.req.query("q") ?? "");
    if (!names.length)
      return c.json(
        {
          error:
            "Enter a name or a full domain ending in " +
            shopTlds.map((t) => "." + t).join(", ") +
            ".",
        },
        400,
      );
    const now = Date.now();
    const key = names.join(",");
    let cached = lookups.get(key);
    if (!cached || cached.expires <= now) {
      if (now - windowStart >= 60_000) {
        windowStart = now;
        remaining = 60;
      }
      if (!remaining || inFlight >= 6) {
        c.header("Retry-After", remaining ? "3" : String(Math.ceil((windowStart + 60_000 - now) / 1000)));
        return c.json({ error: "Too many domain checks. Try again shortly." }, 429);
      }
      remaining--;
      inFlight++;
      for (const [name, entry] of lookups)
        if (entry.expires <= now) lookups.delete(name);
      const quotes = fetchQuotes(names)
        .catch((error) => {
          lookups.delete(key);
          throw error;
        })
        .finally(() => { inFlight--; });
      cached = { expires: now + 30_000, quotes };
      lookups.set(key, cached);
    }
    const quotes = await cached.quotes;
    return c.json({
      currency: "USD",
      termYears: 1,
      checkoutAvailable: allowed(shop),
      results: quotes.flatMap((q) =>
        q.renewalCost === null
          ? []
          : [
              {
                domain: q.domain,
                retailCents: retailPrice(q.cost),
                renewalCents: retailPrice(q.renewalCost),
              },
            ],
      ),
    });
  });
  api.post("/checkout", async (c) => {
    if (!allowed(shop)) throw fail("Domain purchases are not enabled");
    if (
      c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    )
      return c.json({ error: "Expected application/json" }, 415);
    const key = z.uuid().safeParse(c.req.header("Idempotency-Key"));
    const body = input.safeParse(await c.req.json().catch(() => null));
    if (!key.success || !body.success)
      return c.json(
        {
          error:
            "Supply a UUID Idempotency-Key, valid registrant and explicit registration consent",
        },
        400,
      );
    const { domain, registrant: person, expectedRetailCents } = body.data;
    if (!domain.includes(".") || !candidates(domain).includes(domain))
      return c.json({ error: "Unsupported domain" }, 400);
    const workspaceId = c.get("workspaceId");
    const match = and(
      eq(orders.workspaceId, workspaceId),
      eq(orders.requestKey, key.data),
    );
    let [o] = await db.select().from(orders).where(match);
    if (!o) {
      const [quote] = await fetchQuotes([domain]);
      if (!quote || retailPrice(quote.cost) !== expectedRetailCents)
        return c.json({ error: "Quote changed; search again" }, 409);
      const id = crypto.randomUUID();
      const envelope = await encryptValue(
        kek,
        workspaceId,
        id,
        JSON.stringify(person),
        "registrant",
      );
      await db
        .insert(orders)
        .values({
          id,
          workspaceId,
          requestKey: key.data,
          domain,
          wholesaleCents: quote.cost,
          retailCents: expectedRetailCents,
          termsVersion: "namesilo-one-year-v1",
          ...envelope,
        })
        .onConflictDoNothing({
          target: [orders.workspaceId, orders.requestKey],
        });
      [o] = await db.select().from(orders).where(match);
    }
    if (
      o.domain !== domain ||
      o.retailCents !== expectedRetailCents ||
      (await decryptValue(kek, o, "registrant")) !== JSON.stringify(person)
    )
      return c.json(
        { error: "Idempotency-Key already used for another purchase" },
        409,
      );
    if (o.status !== "creating_checkout") return c.json(view(o));
    if (Date.now() >= o.createdAt.getTime() + ttl)
      return c.json({ error: "Checkout expired; search again" }, 409);
    let checkout;
    try {
      checkout = await shop.billing!.checkout(o);
    } catch {
      throw fail("Checkout unavailable; retry with the same Idempotency-Key");
    }
    await db
      .update(orders)
      .set({
        status: "awaiting_payment",
        checkoutId: checkout.id,
        variantId: checkout.variant,
        checkoutUrl: checkout.url,
      })
      .where(and(eq(orders.id, o.id), eq(orders.status, "creating_checkout")));
    return c.json(view(await owned(workspaceId, o.id)), 201);
  });
  api.get("/orders", async (c) =>
    c.json(
      (
        await db
          .select()
          .from(orders)
          .where(eq(orders.workspaceId, c.get("workspaceId")))
          .orderBy(desc(orders.createdAt))
          .limit(50)
      ).map(view),
    ),
  );
  api.get("/orders/:id", async (c) =>
    c.json(view(await owned(c.get("workspaceId"), c.req.param("id")))),
  );
  api.post("/orders/:id/reconcile", async (c) => {
    const o = await owned(c.get("workspaceId"), c.req.param("id"));
    const input = z
      .object({
        paymentId: z
          .string()
          .regex(/^pay_[A-Za-z0-9]+$/)
          .optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json(
        { error: "Expected a JSON object with an optional Whop payment ID" },
        400,
      );
    let id = o.paymentId ?? input.data.paymentId;
    if (!id && shop.billing && o.variantId && o.checkoutId)
      id =
        (await shop.billing.findPayment(o.variantId, o.checkoutId, o.id)) ??
        undefined;
    if (id) await acceptPayment(id, o.id);
    return c.json(view(await owned(o.workspaceId, o.id)));
  });
  async function purchase(
    workspaceId: string,
    domain: string,
    conn: Pick<Database, "select"> = db,
  ) {
    const [order] = await conn
      .select({
        id: orders.id,
        contactId: orders.contactId,
        status: orders.status,
      })
      .from(orders)
      .where(
        and(
          eq(orders.lockedDomain, domain),
          eq(orders.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    return order;
  }
  async function canDeliver(
    workspaceId: string,
    domain: string,
    challenge: string,
    conn: Pick<Database, "select">,
  ) {
    const order = await purchase(workspaceId, domain, conn);
    if (!order) return true;
    if (!shop.registrar) throw fail("Registrar verification unavailable");
    if (order.status !== "registered" || !order.contactId) return false;
    try {
      if (!(await shop.registrar.matches(domain, order.contactId, order.id)))
        return false;
      return await (shop.checkDns ?? hasOwnershipProof)({
        name: "_eachid." + domain,
        value: "eachid-verification=" + challenge,
      });
    } catch {
      throw fail("Registrar or DNS verification unavailable");
    }
  }
  async function configureInbox(
    workspaceId: string,
    email: string,
    id: string,
    action: "add" | "remove",
    conn: Pick<Database, "select">,
  ) {
    const domain = email.split("@")[1];
    const order = await purchase(workspaceId, domain, conn);
    if (!order) return "customer_managed" as const;
    if (order.status !== "registered" || !order.contactId || !shop.registrar)
      return "setup_required" as const;
    try {
      return (await shop.registrar.route(
        domain,
        order.contactId,
        order.id,
        email,
        id,
        action,
      ))
        ? ("ready" as const)
        : ("setup_required" as const);
    } catch {
      return "retry_needed" as const;
    }
  }
  return { api, search, webhook, canDeliver, configureInbox, purchase };
}

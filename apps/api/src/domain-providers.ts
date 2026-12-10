import { WhopClient } from "@whop/sdk";
import { unwrapWebhook } from "@whop/sdk/helpers";
import { z } from "zod";
import { forwardingMx, parseForwards } from "./domain-forwarding";

const field = (length: number) => z.string().trim().min(1).max(length);
export const registrant = z.strictObject({
  firstName: field(32),
  lastName: field(32),
  address: field(128),
  city: field(64),
  region: field(64),
  postalCode: field(16),
  country: z.string().regex(/^[A-Z]{2}$/),
  email: z.email().max(128),
  phone: z.string().regex(/^\+[1-9][0-9]{0,2}\.[0-9]{4,14}$/),
});
export type Registrant = z.infer<typeof registrant>;
// These extensions support single-year registration without a local-presence requirement.
export const shopTlds = [
  "autos",
  "beauty",
  "beer",
  "best",
  "blog",
  "boats",
  "bond",
  "buzz",
  "casa",
  "cfd",
  "click",
  "com",
  "courses",
  "cyou",
  "fit",
  "forum",
  "fun",
  "garden",
  "gay",
  "hair",
  "help",
  "homes",
  "icu",
  "ink",
  "lat",
  "lol",
  "makeup",
  "mom",
  "monster",
  "motorcycles",
  "net",
  "one",
  "online",
  "org",
  "pics",
  "quest",
  "rest",
  "sbs",
  "shop",
  "site",
  "skin",
  "space",
  "store",
  "study",
  "surf",
  "tattoo",
  "top",
  "website",
  "wiki",
  "work",
  "xyz",
  "yachts",
] as const;
export const maxWholesaleCents = 300;
export const retailPrice = (cost: number) =>
  Math.floor((cost * 130 + 50) / 100) + 150;

function cents(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(String(value));
  return match
    ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
    : null;
}

export type Quote = { domain: string; cost: number };
export class InvalidRegistrant extends Error {}
export type Registrar = {
  quotes(domains: string[]): Promise<Quote[]>;
  contact(person: Registrant): Promise<string>;
  register(
    domain: string,
    contactId: string,
    orderId: string,
  ): Promise<number | null>;
  matches(domain: string, contactId: string, orderId: string): Promise<boolean>;
  publishProof(
    domain: string,
    contactId: string,
    orderId: string,
    challenge: string,
  ): Promise<boolean>;
  route(
    domain: string,
    contactId: string,
    orderId: string,
    email: string,
    identityId: string,
    action: "add" | "remove",
  ): Promise<boolean>;
};
export function namesilo(
  key: string,
  request: typeof fetch = fetch,
  mxSetting = "",
): Registrar {
  const mx = forwardingMx(mxSetting);
  async function send(
    operation: string,
    params: Record<string, string>,
    type = "json",
  ) {
    const url = new URL("https://www.namesilo.com/api/" + operation);
    url.search = new URLSearchParams({
      version: "1",
      type,
      key,
      ...params,
    }).toString();
    // NameSilo's API requires secrets in its query string. Never include its URL or raw errors in logs.
    const response = await request(url, {
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Registrar unavailable");
    return response;
  }
  async function call(operation: string, params: Record<string, string>) {
    const response = await send(operation, params);
    const data = z
      .object({
        request: z.object({ operation: z.literal(operation) }),
        reply: z
          .object({ code: z.union([z.number(), z.string()]) })
          .catchall(z.unknown()),
      })
      .parse(await response.json());
    return data.reply;
  }
  const ok = (r: { code: number | string }) => Number(r.code) === 300;
  async function ownership(domain: string, contactId: string, orderId: string) {
    const r = await call("getDomainInfo", { domain });
    if (!ok(r)) {
      if (
        /domain (?:is not (?:active|in your account)|not found)/i.test(
          String(r.detail),
        )
      )
        return null;
      throw new Error("Registrar ownership lookup unavailable");
    }
    const ids = z
      .object({ registrant: z.union([z.string(), z.number()]) })
      .safeParse(r.contact_ids);
    const expires = z.iso.date().safeParse(r.expires);
    if (!expires.success || !ids.success)
      throw new Error("Incomplete registration information");
    if (
      r.portfolio !== "EachID-" + orderId ||
      String(ids.data.registrant) !== contactId ||
      r.status !== "Active" ||
      r.auto_renew !== "No" ||
      expires.data <= new Date().toISOString().slice(0, 10)
    )
      return null;
    return r;
  }
  async function recordsFor(domain: string) {
    const r = await call("dnsListRecords", { domain });
    if (!ok(r)) throw new Error("Registrar DNS unavailable");
    return z
      .array(
        z.object({ host: z.string(), type: z.string(), value: z.string() }),
      )
      .parse(r.resource_record ?? []);
  }
  async function proofState(domain: string, challenge: string) {
    const records = await recordsFor(domain);
    const txt = records
      .filter(
        (rr) =>
          rr.host.toLowerCase().replace(/\.$/, "") === "_eachid." + domain &&
          rr.type === "TXT",
      )
      .map((rr) => rr.value.replace(/^"([^"]*)"$/, "$1"))
      .filter((v) => v.startsWith("eachid-verification="));
    if (txt.some((v) => v !== "eachid-verification=" + challenge))
      return "conflict";
    return txt.length ? "published" : "missing";
  }
  const hosted = (r: Record<string, unknown>) =>
    z
      .array(z.object({ nameserver: z.string() }))
      .min(1)
      .parse(r.nameservers)
      .every((x) => /^ns\d+\.(?:namesilo|dnsowl)\.com\.?$/i.test(x.nameserver));
  async function prepareMx(domain: string) {
    const current = (await recordsFor(domain))
      .filter(
        (r) =>
          r.type === "MX" && r.host.toLowerCase().replace(/\.$/, "") === domain,
      )
      .map((r) => r.value.toLowerCase().replace(/\.$/, ""));
    if (current.some((v) => !/^(?:m|mx)\d+\.emailowl\.com$/.test(v)))
      return false;
    if (!mx.length) return current.length > 0;
    for (const record of mx) {
      if (current.includes(record.host)) continue;
      const r = await call("dnsAddRecord", {
        domain,
        rrtype: "MX",
        rrhost: "",
        rrvalue: record.host,
        rrdistance: String(record.priority),
        rrttl: "3600",
      });
      if (!ok(r)) return false;
    }
    return true;
  }
  return {
    async quotes(domains) {
      const [reply, prices] = await Promise.all([
        call("checkRegisterAvailability", { domains: domains.join(",") }),
        call("getPrices", { registration_domains: "1" }),
      ]);
      if (!ok(reply) || !ok(prices))
        throw new Error("Registrar availability unavailable");
      if (
        [reply.currency, prices.currency].some(
          (v) => v !== undefined && String(v).toUpperCase() !== "USD",
        )
      )
        throw new Error("Unsupported currency");
      // The documented JSON example returns an array, with price, premium and duration per exact domain.
      const rows = z
        .array(z.object({ domain: z.string() }).catchall(z.unknown()))
        .parse(reply.available ?? []);
      const found = new Map<string, number>();
      for (const row of rows) {
        const domain = row.domain.toLowerCase();
        if (!domains.includes(domain)) continue;
        const cost = cents(row.price);
        const rate = z
          .object({ registration: z.union([z.string(), z.number()]) })
          .safeParse(prices[domain.split(".").at(-1)!]);
        if (found.has(domain)) throw new Error("Ambiguous domain quote");
        if (
          cost === null ||
          cost <= 0 ||
          cost > maxWholesaleCents ||
          !rate.success ||
          cents(rate.data.registration) !== cost ||
          ![0, "0"].includes(row.premium as number | string) ||
          !/^(?:[1-9]|10)$/.test(String(row.duration)) ||
          (row.currency !== undefined &&
            String(row.currency).toUpperCase() !== "USD")
        )
          continue;
        found.set(domain, cost);
      }
      return Array.from(found, ([domain, cost]) => ({ domain, cost })).sort(
        (a, b) => a.cost - b.cost || a.domain.localeCompare(b.domain),
      );
    },
    async contact(p) {
      const r = await call("contactAdd", {
        fn: p.firstName,
        ln: p.lastName,
        ad: p.address,
        cy: p.city,
        st: p.region,
        zp: p.postalCode,
        ct: p.country,
        em: p.email,
        ph: p.phone,
      });
      if (
        !ok(r) &&
        /invalid|not valid|required|unsupported/i.test(String(r.detail))
      )
        throw new InvalidRegistrant();
      if (!ok(r) || !/^[1-9][0-9]*$/.test(String(r.contact_id)))
        throw new Error("Registrar contact service unavailable");
      return String(r.contact_id);
    },
    async register(domain, contactId, orderId) {
      const r = await call("registerDomain", {
        domain,
        years: "1",
        private: "1",
        auto_renew: "0",
        contact_id: contactId,
        portfolio: "EachID-" + orderId,
      });
      const charged = cents(r.order_amount);
      if (
        !ok(r) ||
        r.domain !== domain ||
        charged === null ||
        (r.currency !== undefined && String(r.currency).toUpperCase() !== "USD")
      )
        return null;
      return charged;
    },
    async matches(domain, contactId, orderId) {
      return Boolean(await ownership(domain, contactId, orderId));
    },
    async publishProof(domain, contactId, orderId, challenge) {
      const r = await ownership(domain, contactId, orderId);
      if (!r) return false;
      if (!hosted(r)) return false;
      const before = await proofState(domain, challenge);
      if (before !== "missing") return before === "published";
      const added = await call("dnsAddRecord", {
        domain,
        rrtype: "TXT",
        rrhost: "_eachid",
        rrvalue: "eachid-verification=" + challenge,
        rrttl: "3600",
      });
      return ok(added) && (await proofState(domain, challenge)) === "published";
    },
    async route(domain, contactId, orderId, email, identityId, action) {
      const parts = email.split("@");
      if (
        parts.length !== 2 ||
        parts[1] !== domain ||
        !/^[a-z0-9][a-z0-9._+-]*$/i.test(parts[0]) ||
        !z.uuid().safeParse(identityId).success
      )
        return false;
      const r = await ownership(domain, contactId, orderId);
      if (!r || !hosted(r)) return action === "remove";
      const target = "agent+" + identityId + "@inbox.eachid.dev";
      const list = async () =>
        parseForwards(
          await (await send("listEmailForwards", { domain }, "xml")).text(),
        );
      const routes = await list();
      const exact = routes.filter((f) => f.email === email);
      const ours =
        exact.length === 1 &&
        exact[0].targets.length === 1 &&
        exact[0].targets[0] === target;
      if (action === "remove") {
        if (!ours) return true;
        return ok(
          await call("deleteEmailForward", { domain, email: parts[0] }),
        );
      }
      if (
        routes.some((f) => f.email === "*@" + domain || f.email === "*") ||
        (exact.length && !ours)
      )
        return false;
      if (!(await prepareMx(domain))) return false;
      if (ours) return true;
      if (
        !ok(
          await call("configureEmailForward", {
            domain,
            email: parts[0],
            forward1: target,
          }),
        )
      )
        return false;
      const after = (await list()).filter((f) => f.email === email);
      return (
        after.length === 1 &&
        after[0].targets.length === 1 &&
        after[0].targets[0] === target
      );
    },
  };
}

export type Payment = {
  id: string;
  orderId: string;
  account: string | null;
  checkout: string | null;
  variant: string | null;
  product: string | null;
  paidAt: string | null;
  paid: boolean;
  total: number | null;
  refunded: number;
  disputed: boolean;
  fullyRefunded?: boolean;
};
export type Billing = {
  account: string;
  product: string;
  checkout(order: {
    id: string;
    domain: string;
    retailCents: number;
  }): Promise<{ id: string; url: string; variant: string }>;
  event(raw: string, headers: Record<string, string>): string | null;
  payment(id: string): Promise<Payment>;
  findPayment(
    variant: string,
    checkout: string,
    orderId: string,
  ): Promise<string | null>;
  refund(id: string): Promise<void>;
};
export function whop(
  token: string,
  account: string,
  product: string,
  signingKey: string,
): Billing {
  const client = new WhopClient({ token, timeoutInSeconds: 12, maxRetries: 0 });
  return {
    account,
    product,
    async checkout(o) {
      const c = await client.checkoutConfigurations.create(
        {
          account_id: account,
          mode: "payment",
          metadata: { eachid_domain_order: o.id },
          redirect_url:
            "https://eachid.dev/workspace?view=Domains&order=" + o.id,
          variant: {
            product_id: product,
            account_id: account,
            billing_type: "one_time",
            currency: "usd",
            initial_price: o.retailCents / 100,
            override_tax_type: "inclusive",
            stock: 1,
            unlimited_stock: false,
            visibility: "hidden",
            force_create_new_plan: true,
            metadata: { eachid_domain_order: o.id },
            description: "One year of registration for " + o.domain,
          },
        },
        { idempotencyKey: "eachid-domain-" + o.id },
      );
      if (!c.purchase_url || !c.variant?.id || c.account_id !== account)
        throw new Error("Invalid checkout configuration");
      const url = new URL(c.purchase_url);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "whop.com" ||
        url.username ||
        url.password
      )
        throw new Error("Unexpected checkout origin");
      return { id: c.id, variant: c.variant.id, url: url.href };
    },
    event(raw, headers) {
      const event = unwrapWebhook<{ type?: string; data?: { id?: string } }>(
        raw,
        { headers, key: signingKey },
      );
      if (event.type !== "payment.succeeded") return null;
      if (!event.data?.id || !/^pay_[A-Za-z0-9]+$/.test(event.data.id))
        throw new Error("Invalid payment event");
      return event.data.id;
    },
    async findPayment(variant, checkout, orderId) {
      const page = await client.payments.list({
        account_id: account,
        variant_ids: [variant],
        first: 25,
      });
      return (
        page.data.find(
          (p) =>
            p.checkout_configuration_id === checkout &&
            p.metadata?.eachid_domain_order === orderId &&
            p.status === "paid",
        )?.id ?? null
      );
    },
    async payment(id) {
      const p = await client.payments.retrieve({ id });
      const settled =
        p.total?.currency === "usd" ? cents(p.total.amount) : null;
      const presentment =
        p.presentment_total?.currency === "usd"
          ? cents(p.presentment_total.amount)
          : null;
      return {
        id: p.id,
        orderId: String(p.metadata?.eachid_domain_order ?? ""),
        account: p.account_id,
        checkout: p.checkout_configuration_id,
        variant: p.variant_id,
        product: p.product_id,
        paidAt: p.paid_at,
        paid: p.status === "paid" && Boolean(p.paid_at),
        total: settled === presentment ? settled : null,
        refunded: p.refunded_amount
          ? (cents(p.refunded_amount.amount) ?? -1)
          : 0,
        fullyRefunded: Boolean(
          p.refunded_amount &&
            p.total &&
            p.refunded_amount.currency === p.total.currency &&
            Number(p.total.amount) > 0 &&
            Number(p.refunded_amount.amount) >= Number(p.total.amount),
        ),
        disputed: Boolean(p.dispute_alerted_at || p.dispute_created_at),
      };
    },
    async refund(id) {
      await client.payments.refund(
        { id },
        { idempotencyKey: "eachid-refund-" + id },
      );
    },
  };
}

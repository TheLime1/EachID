import { afterAll, beforeAll, expect, test, describe } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { importVaultKey } from "./crypto";
import {
  namesilo,
  retailPrice,
  type Billing,
  type Payment,
  type Registrar,
} from "./domain-providers";
import * as schema from "./schema";

test("NameSilo quotes require positive, exact one-year, nonpremium USD prices under the wholesale cap", async () => {
  const requested = [
    "cheap.xyz",
    "cap.top",
    "premium.xyz",
    "multi.xyz",
    "over.xyz",
    "currency.xyz",
    "unknown.xyz",
  ];
  const row = (domain: string, price: unknown, extra: object = {}) => ({
    domain,
    price,
    premium: 0,
    duration: 1,
    ...extra,
  });
  const available = [
    row("cheap.xyz", "1.35", { duration: 10 }),
    row("cap.top", 3),
    row("premium.xyz", 1, { premium: 1 }),
    row("multi.xyz", 1, { duration: 10 }),
    row("over.xyz", 3.01),
    row("currency.xyz", 2, { currency: "CAD" }),
    { domain: "unknown.xyz", price: 1 },
    row("unrequested.xyz", 0.99),
  ];
  const mock = (async (input: URL) => {
    if (input.pathname === "/api/getPrices")
      return Response.json({
        request: { operation: "getPrices" },
        reply: {
          code: 300,
          xyz: { registration: 1.35, renew: "17.29" },
          top: { registration: 3 },
        },
      });
    expect(input.origin + input.pathname).toBe(
      "https://www.namesilo.com/api/checkRegisterAvailability",
    );
    expect(input.searchParams.get("domains")).toBe(requested.join(","));
    return Response.json({
      request: { operation: "checkRegisterAvailability" },
      reply: { code: 300, available },
    });
  }) as unknown as typeof fetch;
  expect(await namesilo("fixture-key", mock).quotes(requested)).toEqual([
    { domain: "cheap.xyz", cost: 135, renewalCost: 1729 },
    { domain: "cap.top", cost: 300, renewalCost: null },
  ]);
  expect(retailPrice(135)).toBe(326);
  expect(retailPrice(300)).toBe(540);
});

test("exact domain lookup reads NameSilo's singleton response and name-specific renewal", async () => {
  const mock = (async (url: URL) => {
    const operation = url.pathname.split("/").at(-1);
    const result =
      operation === "getPrices"
        ? { cc: { registration: "4.19", renew: "10.49" } }
        : {
            available: {
              domain: {
                domain: "short.cc",
                price: 4.19,
                renew: 9.99,
                premium: 0,
                duration: 10,
              },
            },
          };
    return Response.json({
      request: { operation },
      reply: { code: 300, ...result },
    });
  }) as unknown as typeof fetch;
  expect(await namesilo("fixture-key", mock).quotes(["short.cc"])).toEqual([
    { domain: "short.cc", cost: 419, renewalCost: 999 },
  ]);
});

test("only .cc admits the $4.19 wholesale rate and excludes a one-cent increase", async () => {
  let rate = "4.19";
  const domains = ["short.cc", "short.lol"];
  const mock = (async (url: URL) => {
    const operation = url.pathname.split("/").at(-1);
    const prices = { registration: rate, renew: "9.99" };
    return Response.json({
      request: { operation },
      reply: {
        code: 300,
        ...(operation === "getPrices"
          ? { cc: prices, lol: prices }
          : {
              available: domains.map((domain) => ({
                domain,
                price: rate,
                duration: 1,
                premium: 0,
              })),
            }),
      },
    });
  }) as unknown as typeof fetch;
  const registrar = namesilo("fixture-key", mock);
  expect(await registrar.quotes(domains)).toEqual([
    { domain: "short.cc", cost: 419, renewalCost: 999 },
  ]);
  expect(retailPrice(419)).toBe(695);
  rate = "4.20";
  expect(await registrar.quotes(domains)).toEqual([]);
});

test("registrar proof and forwarding preserve unrelated DNS, conflicting destinations and transferred domains", async () => {
  const id = crypto.randomUUID(),
    domain = "fixture.xyz",
    email = "office@" + domain,
    destination = "agent+" + id + "@inbox.eachid.dev";
  let expires = "2099-01-01",
    forwardTargets: string[] = [],
    mxValue = "m1.emailowl.com";
  let txt = "",
    writes = 0;
  const mock = (async (url: URL) => {
    const operation = url.pathname.split("/").at(-1)!,
      query = url.searchParams;
    const reply = (body: object) =>
      Response.json({ request: { operation }, reply: { code: 300, ...body } });
    if (operation === "getDomainInfo")
      return reply({
        status: "Active",
        expires,
        portfolio: "EachID-" + id,
        auto_renew: "No",
        nameservers: [{ nameserver: "ns1.dnsowl.com" }],
        contact_ids: { registrant: 123 },
      });
    if (operation === "listEmailForwards")
      return new Response(
        "<namesilo><request><operation>listEmailForwards</operation></request><reply><code>300</code>" +
          (forwardTargets.length
            ? "<addresses><email>" +
              email +
              "</email>" +
              forwardTargets
                .map((v) => "<forwards_to>" + v + "</forwards_to>")
                .join("") +
              "</addresses>"
            : "") +
          "</reply></namesilo>",
      );
    if (operation === "dnsListRecords")
      return reply({
        resource_record: [
          { host: domain, type: "MX", value: mxValue },
          ...(txt
            ? [{ host: "_eachid." + domain, type: "TXT", value: txt }]
            : []),
        ],
      });
    writes++;
    if (operation === "dnsAddRecord") {
      expect(query.get("rrhost")).toBe("_eachid");
      txt = query.get("rrvalue")!;
      return reply({ record_id: "rr1" });
    }
    if (operation === "configureEmailForward") {
      expect(query.get("email")).toBe("office");
      forwardTargets = [query.get("forward1")!];
      return reply({});
    }
    if (operation === "deleteEmailForward") {
      forwardTargets = [];
      return reply({});
    }
    throw new Error("Unexpected operation");
  }) as unknown as typeof fetch;
  const api = namesilo("fixture", mock);
  expect(await api.publishProof(domain, "123", id, "workspace")).toBe(true);
  expect(await api.publishProof(domain, "123", id, "workspace")).toBe(true);
  expect(await api.publishProof(domain, "123", id, "foreign")).toBe(false);
  expect(await api.route(domain, "123", id, email, id, "add")).toBe(true);
  expect(await api.route(domain, "123", id, email, id, "add")).toBe(true);
  expect(forwardTargets).toEqual([destination]);
  expect(writes).toBe(2);
  forwardTargets.push("elsewhere@example.test");
  expect(await api.route(domain, "123", id, email, id, "remove")).toBe(true);
  expect(await api.route(domain, "123", id, email, id, "add")).toBe(false);
  expect(writes).toBe(2);
  forwardTargets.pop();
  expect(await api.route(domain, "123", id, email, id, "remove")).toBe(true);
  expect(writes).toBe(3);
  mxValue = "mail.customer.example";
  expect(await api.route(domain, "123", id, email, id, "add")).toBe(false);
  expires = "2000-01-01";
  expect(await api.publishProof(domain, "123", id, "foreign")).toBe(false);
  expect(await api.matches(domain, "123", id)).toBe(false);
  expect(writes).toBe(3);
});
const testUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!testUrl)("domain purchases", () => {
  const pg = postgres(testUrl ?? "", { max: 4 });
  const db = drizzle(pg, { schema });
  const run = crypto.randomUUID();
  const person = {
    firstName: "Example",
    lastName: "Customer",
    address: "23 Example Rd",
    city: "Test",
    region: "NY",
    postalCode: "10001",
    country: "US",
    phone: "+1.2025550100",
    email: "registrant@example.test",
  };
  const payments = new Map<string, Payment>();
  const checkouts = new Map<
    string,
    { id: string; url: string; variant: string }
  >();
  const confirmed = new Map<string, string>();
  const priceChanges = new Map<string, number>();
  const proofs = new Map<string, string>();
  const forwarding = new Map<string, string>();
  const ingestSecret = crypto.randomUUID();
  let purchases = 0;
  let app: ReturnType<typeof createApp>;
  const registrar: Registrar = {
    quotes: async (names) =>
      names.map((domain) => ({
        domain,
        cost: priceChanges.get(domain) ?? 210,
        renewalCost: 488,
      })),
    contact: async (p) => {
      expect(p).toEqual(person);
      return "101";
    },
    register: async (domain, contact, order) => {
      purchases++;
      expect(contact).toBe("101");
      if (domain.startsWith("uncertain"))
        throw new Error("Simulated socket disconnect");
      confirmed.set(domain, order);
      return 220;
    },
    matches: async (domain, contact, order) =>
      contact === "101" && confirmed.get(domain) === order,
    publishProof: async (domain, contact, order, challenge) => {
      if (contact !== "101" || confirmed.get(domain) !== order) return false;
      proofs.set(domain, challenge);
      return true;
    },
    route: async (domain, contact, order, email, id, action) => {
      if (contact !== "101" || confirmed.get(domain) !== order)
        return action === "remove";
      if (action === "add") forwarding.set(email, id);
      else forwarding.delete(email);
      return true;
    },
  };
  const billing: Billing = {
    account: "biz_fixture",
    product: "prod_fixture",
    checkout: async (o) => {
      const c = {
        id: "ch_" + o.id,
        url: "https://whop.com/checkout/" + o.id,
        variant: "plan_" + o.id,
      };
      checkouts.set(o.id, c);
      return c;
    },
    event: (body, headers) => {
      if (headers["webhook-signature"] !== "fixture-signature")
        throw new Error("Signature");
      return JSON.parse(body).id;
    },
    payment: async (id) => {
      const p = payments.get(id);
      if (!p) throw new Error("Unknown test payment");
      return { ...p };
    },
    findPayment: async (v, c, o) =>
      Array.from(payments.values()).find(
        (p) => p.variant === v && p.checkout === c && p.orderId === o,
      )?.id ?? null,
    refund: async (id) => {
      const p = payments.get(id)!;
      p.refunded = p.total!;
    },
  };
  const request = (
    path: string,
    method = "GET",
    data?: unknown,
    owner = "owner",
    key?: string,
  ) =>
    app.request("/v1/domain-shop" + path, {
      method,
      headers: {
        Authorization: "Bearer " + owner,
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const postEvent = (id: string, signature = "fixture-signature") =>
    app.request("/webhooks/whop/domain-shop", {
      method: "POST",
      headers: {
        "webhook-signature": signature,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id }),
    });
  const body = (domain: string) => ({
    domain,
    expectedRetailCents: 423,
    acceptTerms: true,
    registrant: person,
  });
  const pay = (o: { id: string }, extra: Partial<Payment> = {}) => {
    const c = checkouts.get(o.id)!;
    const p: Payment = {
      id: "pay_" + crypto.randomUUID().replaceAll("-", ""),
      orderId: o.id,
      account: billing.account,
      product: billing.product,
      checkout: c.id,
      variant: c.variant,
      total: 423,
      paid: true,
      paidAt: new Date().toISOString(),
      refunded: 0,
      disputed: false,
      ...extra,
    };
    payments.set(p.id, p);
    return p;
  };
  beforeAll(async () => {
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL("../migrations/", import.meta.url),
      ),
    });
    app = createApp({
      db,
      origins: [],
      kek: await importVaultKey(
        Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
          "base64",
        ),
      ),
      ingestSecret,
      authenticate: async (r) => {
        const actor = r.headers.get("Authorization")?.slice(7);
        return actor && ["owner", "other"].includes(actor)
          ? { userId: run + actor, orgId: null, orgRole: null }
          : null;
      },
      shop: {
        enabled: true,
        billing,
        registrar,
        checkDns: async (record) =>
          record.value ===
          "eachid-verification=" +
            proofs.get(record.name.slice("_eachid.".length)),
      },
    });
  });
  afterAll(async () => {
    const condition = inArray(schema.workspaces.clerkUserId, [
      run + "owner",
      run + "other",
    ]);
    const ids = db
      .select({ id: schema.workspaces.id })
      .from(schema.workspaces)
      .where(condition);
    try {
      await db
        .delete(schema.identities)
        .where(inArray(schema.identities.workspaceId, ids));
      await db.delete(schema.agentAllocations).where(inArray(schema.agentAllocations.workspaceId, ids));
      await db
        .delete(schema.domainOrders)
        .where(inArray(schema.domainOrders.workspaceId, ids));
      await db
        .delete(schema.domains)
        .where(inArray(schema.domains.workspaceId, ids));
      await db.delete(schema.workspaces).where(condition);
    } finally {
      await pg.end();
    }
  });

  test("public search exposes retail offers only and never authorizes orders", async () => {
    const response = await app.request("/v1/domain-shop/search?q=Demo.xyz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checkoutAvailable: true, currency: "USD", termYears: 1,
      results: [{ domain: "demo.xyz", retailCents: 423, renewalCents: 784 }],
    });
    expect((await app.request("/v1/domain-shop/orders")).status).toBe(401);
    expect((await app.request("/v1/domain-shop/checkout", { method: "POST" })).status).toBe(401);
    expect((await app.request("/v1/domain-shop/search?q=bad/path")).status).toBe(400);
  });

  test("a signed, exactly matched one-time payment attaches only the confirmed customer registration", async () => {
    const domain = "shop-" + run + ".xyz";
    const browse = await (await request("/search?q=short")).json();
    expect(
      browse.results.map((r: { domain: string }) => r.domain).sort(),
    ).toEqual([
      "short.cc",
      "short.fun",
      "short.icu",
      "short.ink",
      "short.lol",
      "short.top",
      "short.xyz",
    ]);
    expect((await request("/search?q=short.hair")).status).toBe(400);
    expect((await request("/search?q=short.yachts")).status).toBe(400);
    const search = await (await request("/search?q=" + domain)).json();
    expect(search.results).toEqual([
      { domain, retailCents: 423, renewalCents: 784 },
    ]);
    expect(
      (
        await request(
          "/checkout",
          "POST",
          { ...body(domain), acceptTerms: false },
          "owner",
          crypto.randomUUID(),
        )
      ).status,
    ).toBe(400);
    const key = crypto.randomUUID();
    const o = await (
      await request("/checkout", "POST", body(domain), "owner", key)
    ).json();
    expect(o.status).toBe("awaiting_payment");
    expect(
      (
        await (
          await request("/checkout", "POST", body(domain), "owner", key)
        ).json()
      ).id,
    ).toBe(o.id);
    expect(
      (await request("/orders/" + o.id, "GET", undefined, "other")).status,
    ).toBe(404);
    const [stored] = await db
      .select()
      .from(schema.domainOrders)
      .where(eq(schema.domainOrders.id, o.id));
    expect(JSON.stringify(stored)).not.toContain(person.email);
    expect((await postEvent("missing", "bad")).status).toBe(401);
    for (const mismatch of [
      { account: "biz_other" },
      { checkout: "ch_other" },
      { variant: "plan_other" },
      { product: "prod_other" },
      { paid: false },
      { disputed: true },
    ]) {
      const p = pay(o, mismatch);
      expect((await postEvent(p.id)).status).toBe(204);
    }
    expect((await (await request("/orders/" + o.id)).json()).status).toBe(
      "awaiting_payment",
    );
    const p = pay(o);
    const before = purchases;
    await Promise.all([postEvent(p.id), postEvent(p.id)]);
    expect((await (await request("/orders/" + o.id)).json()).status).toBe(
      "registered",
    );
    expect(purchases - before).toBe(1);
    const [registered] = await db
      .select()
      .from(schema.domainOrders)
      .where(eq(schema.domainOrders.id, o.id));
    expect(registered.retailCents).toBe(423);
    expect(registered.registrarCents).toBe(220);
    const [owned] = await db
      .select()
      .from(schema.domains)
      .where(eq(schema.domains.name, domain));
    expect(owned.workspaceId).toBe(registered.workspaceId);
    expect(owned.verifiedAt).toBeInstanceOf(Date);
    expect(proofs.get(domain)).toBe(owned.challenge);
    const connected = await app.request("/v1/domains", { headers: { Authorization: "Bearer owner" } });
    expect(await connected.json()).toContainEqual(expect.objectContaining({name:domain, automaticForwarding:true}));
    expect((await app.request("/v1/domains/" + owned.id, {
      method: "DELETE", headers: { Authorization: "Bearer owner" },
    })).status).toBe(409);
    const newAgent = await app.request("/v1/agents", {
      method: "POST",
      headers: { Authorization: "Bearer owner", "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ name: "Research", email: "research@" + domain }),
    });
    expect(newAgent.status).toBe(201);
    const agent = await newAgent.json();
    expect(agent.routingStatus).toBe("ready");
    expect(forwarding.get(agent.email)).toBe(agent.id);
    const email = "info@" + domain;
    const create = () =>
      app.request("/v1/identities", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, name: "info", agent: "team" }),
      });
    const inbox = await (await create()).json();
    expect(inbox.routingStatus).toBe("ready");
    expect(forwarding.get(email)).toBe(inbox.id);
    expect((await create()).status).toBe(200);
    const deliver = () =>
      app.request("/internal/email", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + ingestSecret,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          deliveryId: "e".repeat(64),
          recipient: inbox.forwardingAddress,
          sender: "",
          subject: "test",
          text: "fixture",
          truncated: false,
          receivedAt: new Date().toISOString(),
        }),
      });
    expect((await deliver()).status).toBe(201);
    confirmed.delete(domain);
    expect((await deliver()).status).toBe(404);
    confirmed.set(domain, o.id);
    expect(
      (
        await app.request("/v1/identities/" + inbox.id, {
          method: "DELETE",
          headers: { Authorization: "Bearer owner" },
        })
      ).status,
    ).toBe(204);
    expect(forwarding.has(email)).toBe(false);
  });
  test("price changes refund and ambiguous submission reconciles by provider evidence without resubmission", async () => {
    const domain = "cost-" + run + ".xyz";
    const o = await (
      await request(
        "/checkout",
        "POST",
        body(domain),
        "owner",
        crypto.randomUUID(),
      )
    ).json();
    const p = pay(o);
    priceChanges.set(domain, 215);
    const before = purchases;
    expect((await postEvent(p.id)).status).toBe(204);
    expect((await (await request("/orders/" + o.id)).json()).status).toBe(
      "refunded",
    );
    expect(purchases).toBe(before);
    const uncertain = "uncertain-" + run + ".xyz";
    const u = await (
      await request(
        "/checkout",
        "POST",
        body(uncertain),
        "owner",
        crypto.randomUUID(),
      )
    ).json();
    const verified = pay(u);
    await postEvent(verified.id);
    await postEvent(verified.id);
    expect((await (await request("/orders/" + u.id)).json()).status).toBe(
      "review_required",
    );
    confirmed.set(uncertain, u.id);
    expect(
      (
        await (
          await request("/orders/" + u.id + "/reconcile", "POST", {})
        ).json()
      ).status,
    ).toBe("registered");
    expect(purchases).toBe(before + 1);
  });
});

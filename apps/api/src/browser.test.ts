import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { whopBilling } from "./whop";
import { encryptValue, importVaultKey } from "./crypto";
import { worker, cloudConfig } from "./cloud-worker";
import { providers, price } from "./cloud-provider";
import { Hono } from "hono";
import type { Database, AppEnv } from "./types";
import { browserRoutes, site, startJobCleanup } from "./browser";
import { drive, TaskFailed, type Driver } from "./cloud-drive";
import { handleAgreement } from "./cloud-agreements";
import { accountActions, matchingAccount } from "./cloud-actions";
import { publicLogin } from "./cloud-verification";
import { chromium } from "playwright-core";
import { credits, type BrowserRun } from "@eachid/contracts/browser";
import * as schema from "./schema";
const {
  browserJobs: jobs,
  workspaces,
  identities,
  inboxPrefixes,
  domains,
} = schema;
const uuid = () => crypto.randomUUID();
const owner = "user_" + uuid();
const config = {
  users: [owner],
  browserKey: "fake",
  openaiKey: "fake",
  proxyCountry: "us",
  concurrency: 1,
};

test("Whop only matches a verified address on the EachID Cloud plan and redacts failures", async () => {
  let email: string | null = null;
  let calls = 0;
  const billing = whopBilling(
    "fixture-key",
    async () => email,
    async (url, init) => {
      calls++;
      const params = new URL(url).searchParams;
      expect(params.get("account_id")).toBe("biz_UdLFzGa6Wnoeyp");
      expect(params.get("product_ids")).toBe("prod_zFr6c4F5nFLS1");
      expect(params.get("variant_ids")).toBe("plan_FUHJ2XbWelrzk");
      expect(params.get("membership_status")).toBe("active");
      expect(init.redirect).toBe("error");
      if (params.has("user_ids")) throw Error("fixture-key");
      return Response.json({
        data: [{ user: { id: "user_demo", email: "buyer@example.test" } }],
      });
    },
  );
  await expect(billing.match("subject")).rejects.toThrow("Verify your primary");
  expect(calls).toBe(0);
  email = "other@example.test";
  await expect(billing.match("subject")).rejects.toThrow("could not confirm");
  email = "Buyer@example.test";
  expect(await billing.match("subject")).toBe("user_demo");
  await expect(billing.active("user_demo")).rejects.toThrow(
    "Could not verify Cloud access",
  );
});

test("credits round up once per task and waive infrastructure faults", () => {
  const meter = {
    version: "fixture",
    calls: [price("signup", { input_tokens: 0, output_tokens: 0 })],
    sessions: [{phase: "signup" as const, pending: false, browser: .1, proxy: .2, mb: 0}],
  };
  expect(credits(meter)).toBe(30);
  meter.calls.push(price("signup", {input_tokens: 1, output_tokens: 1}));
  expect(credits(meter)).toBe(31);
  expect(credits({ ...meter, creditsWaived: true })).toBe(0);
});
test("feature switch and model accounting", () => {
  expect(cloudConfig({})).toBeUndefined();
  const env = {
    CLOUD_BROWSER_ENABLED: "true",
    CLOUD_OWNER_CLERK_USER_ID: owner,
    OPENAI_API_KEY: "fake",
    BROWSER_USE_API_KEY: "fake",
  };
  expect(cloudConfig(env)).toMatchObject({ concurrency: 10, users: [owner] });
  expect(
    cloudConfig({
      ...env,
      CLOUD_BROWSER_CONCURRENCY: "50",
      CLOUD_ADDITIONAL_CLERK_USER_IDS: "user_two, *, user_two",
    }),
  ).toMatchObject({ concurrency: 10, users: [owner, "user_two"] });
  expect(
    cloudConfig({ ...env, CLOUD_BROWSER_CONCURRENCY: "2" })?.concurrency,
  ).toBe(2);
  for (const input of [
    "http://example.org",
    "https://x@y.com",
    "https://127.0.0.1",
    "https://localhost",
    "https://eachid.dev",
    "https://example.org/?secret",
  ])
    expect(site(input)).toBeNull();
  expect(site("https://example.org/signup")).toBe("https://example.org/signup");
  expect(
    price("verify", {
      input_tokens: 10000,
      input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 1000 },
      output_tokens: 2000,
      output_tokens_details: { reasoning_tokens: 1800 },
    }).usd,
  ).toBeCloseTo(0.001845, 9);
});
test("SOLVE_CAPTCHAS controls Browser Use CAPTCHA solving for the benchmark or all sites and rejects unsupported settings", async () => {
  for (const [value, expected] of [
    [undefined, [true, false, false]],
    ["0", [true, false, false]],
    ["1", [true, true, true]],
    ["", [false, false, false]],
    ["true", [false, false, false]],
  ] as const) {
    const settings = cloudConfig({
      CLOUD_BROWSER_ENABLED: "true", CLOUD_OWNER_CLERK_USER_ID: owner,
      BROWSER_USE_API_KEY: "fake", OPENAI_API_KEY: "fake", SOLVE_CAPTCHAS: value,
    })!;
    const sent: boolean[] = [];
    const provider = providers(settings, async (_, init) => {
      sent.push(JSON.parse(String(init.body)).solveCaptchas);
      return Response.json({ id: uuid(), cdpUrl: "wss://example.invalid" });
    });
    await provider.start(uuid(), "signup", true);
    await provider.start(uuid(), "signup", false);
    await provider.start(uuid(), "signin", false);
    expect(sent).toEqual([...expected]);
  }
});
test.skipIf(!process.env.CHROMIUM_PATH)("signup never reuses unrelated controls or accepts an edited or cross-origin form", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const origin = "https://example.org";
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: `
      <a href="https://other.example.org/login">Sign in</a><a href="/login?token=test">Login</a>
      <a href="/auth/sign-in">Sign in</a>
      <form><input name=email value="fixture@example.org"><input type=password value="test">
        <button formaction="https://other.example.org/">Register</button></form>` }));
    await page.goto(origin);
    expect(await publicLogin(page, origin)).toBe(origin + "/auth/sign-in");
    const state = { goal: "signup" as const, fields: { email: 0, handle: 0, password: 0 },
      submitted: false, emailStepComplete: false, recentActions: [] };
    const { fields, options } = await accountActions(page, state);
    expect(state.fields).toEqual({ email: 1, handle: 0, password: 1 });
    const matches = () => matchingAccount(options.get("click signup")!, fields, "fixture@example.org", "test", "", false);
    expect(await matches()).toBe(false);
    await page.locator("button").evaluate(el => el.removeAttribute("formaction"));
    expect(await matches()).toBe(true);
    await page.locator("form").evaluate(el => el.insertAdjacentHTML("beforeend", '<input hidden type=password value=other>'));
    expect(await matches()).toBe(false);
    await page.setContent(`<form><input type=email value="fixture@example.org"><input type=password value="test">
      <button>Register</button><button>Create account</button><button>Continue</button></form>`);
    expect((await accountActions(page, state)).options.size).toBe(0);
    await page.getByRole("button", { name: /Register|Create account/ }).evaluateAll(nodes => nodes.forEach(node => node.remove()));
    expect([...(await accountActions(page, state)).options.keys()]).toEqual(["click signup"]);
    await page.setContent("<button>Account menu</button><button>Register</button>");
    const after = await accountActions(page, { ...state, submitted: true });
    expect([...after.options.keys()]).toEqual(["open account menu"]);
    const done = await accountActions(page, { ...state, submitted: true, recentActions: ["open account menu"] });
    expect(done.options.size).toBe(0);
  } finally {
    await browser.close();
  }
}, 15000);
test("only normalized actions reach the model, with standalone browser billing", async () => {
  const calls: { url: string; body: any; method: string }[] = [];
  const remote = uuid();
  const p = providers(config, async (url, init) => {
    calls.push({
      url,
      body: init.body ? JSON.parse(String(init.body)) : null,
      method: init.method!,
    });
    if (url.endsWith("/responses"))
      return Response.json({
        usage: { input_tokens: 20, output_tokens: 12 },
        output: [
          { type: "message", content: [{ text: '{"action":"fill email"}' }] },
        ],
      });
    if (init.method === "POST")
      return Response.json({ id: remote, cdpUrl: "wss://example.invalid" });
    return Response.json({
      status: "stopped",
      browserCost: "0.001",
      proxyCost: ".003",
      proxyUsedMb: "0.6",
    });
  });
  const session = await p.start(uuid(), "signup", false);
  expect(calls[0].body).toMatchObject({
    enableRecording: false,
    solveCaptchas: false,
    proxyCountryCode: "us",
  });
  let prompt = "";
  const result = await p.decide(
    "signup",
    ["fill email"],
    new AbortController().signal,
    false,
    (_, instructions) => { prompt = instructions; },
  );
  expect(prompt).toBe(calls[1].body.instructions);
  expect(result.action).toBe("fill email");
  expect(calls[1].body).toMatchObject({
    model: "gpt-6-luna",
    reasoning: { effort: "high" },
    store: false,
    input: JSON.stringify({ phase: "signup", controls: ["fill email"] }),
  });
  expect(await p.stop(session.id, "signup")).toMatchObject({
    browser: 0.001,
    proxy: 0.003,
    stopped: true,
    pending: true,
  });
  expect(calls[2].body).toEqual({ action: "stop" });
  expect(calls[3].method).toBe("GET");
});
test("protected fills distinguish an explicit stop from refusal and malformed output", async () => {
  let part: Record<string, string> = {
    type: "output_text",
    text: JSON.stringify({ action: "fill email" }),
  };
  const p = providers(config, async (_, init) => {
    const body = JSON.parse(String(init.body));
    expect(body.instructions).toContain("disposable practice account");
    expect(body.instructions).toContain("protected input");
    return Response.json({
      status: "completed",
      usage: { input_tokens: 180, output_tokens: 50 },
      output: [{ type: "reasoning" }, { type: "message", content: [part] }],
    });
  });
  const decide = () =>
    p.decide(
      "signup",
      ["fill email", "fill password"],
      new AbortController().signal,
      true,
    );
  expect((await decide()).action).toBe("fill email");
  part.text = '{"action":"stop"}';
  expect((await decide()).reason).toBe("Model could not determine a safe next step");
  part.text = "untrusted provider text";
  expect((await decide()).reason).toBe("Model response could not be read");
  part = { type: "refusal", refusal: "untrusted provider text" };
  const declined = await decide();
  expect(declined.reason).toBe("Model declined this step");
  expect(declined.usage.output).toBe(50);
  expect(JSON.stringify(declined)).not.toContain("untrusted");
});
test("a delayed endpoint reuses the same allocation and accepts HTTPS discovery", async () => {
  const id = uuid();
  const methods: string[] = [];
  const p = providers(config, async (_url, init) => {
    methods.push(init.method!);
    return Response.json({
      id,
      cdpUrl: init.method === "POST" ? null : "https://example.invalid/cdp",
    });
  });
  const allocated = await p.start(uuid(), "signup", true);
  expect(await p.connection(allocated)).toBe("https://example.invalid/cdp");
  expect(methods).toEqual(["POST", "GET"]);
});
test.skipIf(!process.env.CHROMIUM_PATH)("Cloud scrolls agreement panes and pages and leaves unrelated consent alone", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <dialog open><h2>Updated Terms of Service</h2>
        <div style="height:100px; overflow:auto" onscroll="if (this.scrollTop + this.clientHeight >= this.scrollHeight) document.querySelector('button').disabled = false">
          <div style="height:1200px">Agreement</div>
        </div>
        <button disabled onclick="this.closest('dialog').close()">I agree</button>
      </dialog>`);
    expect(await handleAgreement(page)).toBe("disabled");
    await page.waitForSelector("button:enabled");
    expect(await handleAgreement(page)).toBe("handled");
    expect(await page.locator("dialog").isVisible()).toBe(false);

    await page.setContent(`
      <div style="height:200vh">License</div>
      <label><input type="checkbox" disabled>I accept the EULA</label>
      <script>window.onscroll = () => {
        if (scrollY + innerHeight >= document.documentElement.scrollHeight)
          document.querySelector('input').disabled = false;
      }</script>`);
    expect(await handleAgreement(page)).toBe("disabled");
    await page.waitForSelector("input:enabled");
    expect(await handleAgreement(page)).toBe("handled");
    expect(await page.locator("input").isChecked()).toBe(true);

    await page.setContent(`
      <label><input type="checkbox">I accept the terms and start a paid trial</label>
      <label><input type="checkbox">Send me offers</label>
      <a href="/privacy">Privacy Policy</a>
      <dialog open><h2>Cookies</h2><button onclick="this.remove()">Accept</button></dialog>`);
    expect(await handleAgreement(page)).toBe("none");
    expect(await page.locator("button").isVisible()).toBe(true);
    await page.locator("dialog").evaluate(el => el.remove());
    expect(await handleAgreement(page)).toBe("none");
    expect(await page.locator(":checked").count()).toBe(0);
    await page.setContent('<form><input type="password"><button>Accept terms</button></form>');
    expect(await handleAgreement(page)).toBe("none");
    await page.setContent('<label><input type="checkbox">I agree to the Terms of Service and acknowledge the Privacy Policy and confirm my age</label>');
    expect(await handleAgreement(page)).toBe("none");
    expect(await page.locator("input").isChecked()).toBe(false);
  } finally {
    await browser.close();
  }
}, 15000);

test("the API rejects unsafe website destinations and benchmark website details before touching billing or storage", async () => {
  const app = new Hono<AppEnv>();
  const db = new Proxy({} as Database, { get() { throw Error("Unexpected database access"); } });
  app.use("*", async (c, next) => {
    c.set("workspaceId", uuid());
    return next();
  });
  app.route("/browser", browserRoutes(db, [owner], "https://eachid.dev"));
  for (const task of ["signup", "signin", "benchmark"]) {
    const response = await app.request("/browser", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        task, mode: "cloud", website: "https://localhost/",
        identityId: uuid(), idempotencyKey: uuid(),
      }),
    });
    expect(response.status).toBe(422);
  }
});

test("the driver rejects legacy website jobs before accessing the database or a browser", async () => {
  for (const task of ["signup", "signin"]) {
    const driver = { job: { task } } as Driver;
    await expect(drive(driver)).rejects.toThrow("Request a new Cloud task");
  }
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("isolated browser jobs", () => {
  const client = postgres(url ?? "", { max: 5 }),
    db = drizzle(client, { schema });
  const prefix = "ben" + uuid().slice(0, 8),
    other = "user_" + uuid();
  let app: ReturnType<typeof createApp>, kek: CryptoKey, credentialKek: CryptoKey;
  const request = (
    path: string,
    body?: object,
    token = owner,
    method = body ? "POST" : "GET",
  ) =>
    app.request("/v1/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const post = async (path: string, body?: object, token?: string) => {
    const response = await request(path, body, token);
    expect(response.status).toBe(200);
    return response.json();
  };
  const allocate = async () =>
    (
      await post("inboxes/provision", {
        service: "Test",
        reuse: false,
        idempotencyKey: uuid(),
        domain: "eachid.email",
      })
    ).results[0];
  const make = async (mode: string) => {
    const box = await allocate();
    return post("browser", {
      identityId: box.id,
      task: "benchmark",
      mode,
      idempotencyKey: uuid(),
    });
  };
  const start = (j: BrowserRun) =>
    post("browser/" + j.id + "/start", {
      target: j.target,
      task: j.task,
      identityId: j.identityId,
      approveVault: true,
    });
  beforeAll(async () => {
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL("../migrations/", import.meta.url),
      ),
    });
    kek = await importVaultKey(
      Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
        "base64",
      ),
    );
    credentialKek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
    app = createApp({
      db, credentialKek, ownerId: owner,
      kek,
      cloudUsers: config.users,
      ingestSecret: uuid(),
      origins: ["https://eachid.dev"],
      githubUsername: async (id) => (id === owner ? prefix : null),
      authenticate: async (r) => ({
        userId: r.headers.get("Authorization")!.slice(7),
      }),
      mcpAuth: {
        resource: "https://api.eachid.dev/mcp",
        issuer: "https://clerk.example.test",
        verify: async (token) => ({
          userId: token === "full" ? owner : token,
          scopes: token === "full"
            ? ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"]
            : ["inboxes:write", "inboxes:read"],
          clientId: "test-client",
          id: "test-id",
        }),
      },
    });
  });
  afterAll(async () => {
    const owned = inArray(workspaces.clerkUserId, [owner, other]);
    const ids = db.select({ id: workspaces.id }).from(workspaces).where(owned);
    await db.delete(schema.vaultEntries).where(inArray(schema.vaultEntries.workspaceId, ids));
    await db.delete(identities).where(inArray(identities.workspaceId, ids));
    await db
      .delete(inboxPrefixes)
      .where(inArray(inboxPrefixes.workspaceId, ids));
    await db.delete(domains).where(inArray(domains.workspaceId, ids));
    await db.delete(workspaces).where(owned);
    await client.end();
  });
  test("simultaneous allocations, explicit addresses, preferences and retry keys", async () => {
    const provision = (key: string) =>
      post("inboxes/provision", {
        service: "Steam",
        count: 2,
        idempotencyKey: key,
      });
    const key = uuid();
    const [a, b, retry] = await Promise.all([
      provision(key),
      provision(uuid()),
      provision(key),
    ]);
    expect(a).toEqual(retry);
    expect(a.results[0].icon).toBe("gamepad");
    expect([...a.results, ...b.results].map((r) => r.email).sort()).toEqual(
      [1, 2, 3, 4].map((i) => prefix + ".steam" + i + "@eachid.email"),
    );
    const w = a.results[0].workspaceId,
      domain = uuid() + ".example.org";
    await db.insert(domains).values({
      workspaceId: w,
      name: domain,
      verifiedAt: new Date(),
      routingVerifiedAt: new Date(),
      challenge: uuid(),
    });
    expect((await provision(uuid())).results[0].email).toBe(prefix + ".steam5@eachid.email");
    const batch = await post("inboxes/provision", {
      service: "Test",
      domain,
      remember: true,
      names: ["Blue"],
      addresses: ["ocean@" + domain],
      idempotencyKey: uuid(),
    });
    expect(batch.results[0]).toMatchObject({
      name: "Blue",
      email: "ocean@" + domain,
    });
    expect((await post("inboxes/preferences")).domain).toBeNull();
    const fresh = await post("inboxes/provision", {
      service: "Steam", reuse: false, idempotencyKey: uuid(),
    });
    expect(fresh.results[0].email).toBe(prefix + ".steam7@eachid.email");
    const reuse = await provision(uuid());
    expect(reuse.results[0]).toEqual(batch.results[0]);
    expect(reuse.results[1].email).toBe(prefix + ".steam8@eachid.email");
  });
  // This suite tests directory metadata. No secret decryption is needed.
  const vaultStub = {
    wrappedKey: "test", wrapIv: "AAAAAAAAAAAAAAAA",
    dataIv: "AAAAAAAAAAAAAAAA", ciphertext: "private",
  };
  test("reuse skips registered accounts and busy mailboxes and preserves explicit names", async () => {
    const { workspaceId } = await allocate();
    const domain = uuid() + ".example.org";
    await db.insert(domains).values({
      workspaceId, name: domain, verifiedAt: new Date(), routingVerifiedAt: new Date(), challenge: uuid(),
    });
    const batch = (data: object) => post("inboxes/provision", {
      domain, service: "demo.test", idempotencyKey: uuid(), ...data,
    });
    const { results: [a, b, c, d] } = await batch({
      service: "unrelated", names: ["Alpha", "Beta", "Charlie", "Delta"], count: 4,
    });
    await db.insert(schema.inventory).values({
      workspaceId, identityId: a.id, service: "demo.test", serviceKey: "demo.test",
      method: "passwordless", status: "active",
    });
    const job = await post("browser", {
      identityId: c.id, task: "benchmark", mode: "local", idempotencyKey: uuid(),
    });
    const [login] = await db.insert(schema.vaultEntries).values({
      workspaceId, id: uuid(), identityId: b.id, label: "demo.test", serviceKey: "demo.test",
      ...vaultStub,
    }).returning();
    try {
      const key = uuid();
      const reused = await batch({ service: "https://www.Demo.test/login", idempotencyKey: key });
      expect(reused.results).toEqual([d]);
      expect(await batch({ service: "https://www.Demo.test/login", idempotencyKey: key })).toEqual(reused);
      const settings = await request("inboxes/preferences", { automatic: false }, owner, "PATCH");
      expect(settings.status).toBe(200);
      expect((await batch({})).needs).toBe("explicit_names");
      expect((await batch({ service: "different.test" })).results).toEqual([a]);
      expect((await batch({ names: ["Nimbus"] })).results[0]).toMatchObject({
        email: "nimbus@" + domain, name: "Nimbus",
      });
      expect((await batch({ names: ["Nimbus"] })).results).toEqual([{error:"Address already in use"}]);
    } finally {
      await request("inboxes/preferences", { automatic: true }, owner, "PATCH");
      await post("browser/" + job.id + "/cancel", {});
      await db.delete(schema.vaultEntries).where(eq(schema.vaultEntries.id, login.id));
    }
  });
  test("directory pages remain bounded across thousands of records", async () => {
    const inbox = await allocate();
    const workspaceId = inbox.workspaceId;
    const stub = {
      wrappedKey: "private",
      wrapIv: "private",
      dataIv: "private",
      ciphertext: "private",
    };
    const at = new Date();
    try {
      for (let i = 0; i < 5; i++) {
        const rows = await db
          .insert(identities)
          .values(
            Array.from({ length: 250 }, (_, index) => {
              const name = "fixture" + String(i * 250 + index).padStart(4, "0");
              return {
                workspaceId,
                name,
                agent: name,
                email: prefix + "." + name + "@eachid.email",
                icon: "gamepad",
              };
            }),
          )
          .returning();
        await db.insert(schema.vaultEntries).values(
          rows.map((r) => ({
            workspaceId,
            id: uuid(),
            label: "demo",
            serviceKey: "demo",
            identityId: r.id,
            ...vaultStub,
            createdAt: at,
          })),
        );
        await db.insert(schema.messages).values(
          rows.map((r) => ({
            identityId: r.id,
            id: uuid(),
            deliveryId: uuid(),
            subject: "fixture",
            sender: "example",
            ...stub,
            receivedAt: at,
            truncated: false,
          })),
        );
      }
      const directory = "identities?page=50&q=fixture&forService=";
      expect((await post(directory + "Demo")).items[0].linked).toBe(true);
      expect((await post(directory + "another")).items[0].linked).toBe(false);
      for (const path of ["vault", "messages", "identities"]) {
        const page = (n: number) => post(path + "?page=" + n + "&q=fixture");
        const one = await page(1),
          two = await page(2),
          last = await page(50);
        expect(one.total).toBe(1250);
        expect(last.items.length).toBe(25);
        expect(
          new Set([...one.items, ...two.items].map((r) => r.id)).size,
        ).toBe(50);
        expect(JSON.stringify(one)).not.toContain("private");
        expect((await post(path + "?page=1&q=fixture1249")).total).toBe(1);
        expect(
          (await post(path + "?page=1&q=fixture", undefined, other)).total,
        ).toBe(0);
        expect((await request(path + "?page=0")).status).toBe(400);
        expect((await request(path + "?page=1&size=9999")).status).toBe(400);
      }
    } finally {
      await db
        .delete(schema.vaultEntries)
        .where(eq(schema.vaultEntries.workspaceId, workspaceId));
    }
  }, 30000);
  test("MCP queues authorized Cloud signups only once and leaves sign-ins pending", async () => {
    const inbox = await allocate();
    const invoke = (name: string, args: object, token = "full") =>
      app.request("/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
        }),
      });
    const call = async (name: string, args: object, token?: string) => {
      const response = await invoke(name, args, token);
      expect(response.status).toBe(200);
      const { result } = await response.json();
      expect(result.isError).not.toBe(true);
      return JSON.parse(result.content[0].text);
    };
    const { total } = await call("list_identities", { page: 1 }, owner);
    expect(total).toBeGreaterThan(0);
    expect(await call("list_identities", { verifySetup: true })).toEqual({ total });
    const args = {
      task: "signup", mode: "cloud", website: "https://signup.example.test/",
      identityId: inbox.id, idempotencyKey: uuid(),
    };
    const tool = "request_browser_task";
    expect((await invoke(tool, args, owner)).status).toBe(403);
    expect((await invoke(tool, { ...args, task: "signin" }, owner)).status).toBe(403);
    const run = await call(tool, args);
    expect(run.status).toBe("queued");
    expect(run.url).toBeUndefined();
    expect((await call(tool, args)).id).toBe(run.id);
    const [record] = await db.select().from(jobs).where(eq(jobs.id, run.id));
    expect(record.queuedAt).not.toBeNull();
    await post("browser/" + run.id + "/cancel", {});
    expect((await call(tool, args)).status).toBe("cancelled");
    const rest = { ...args, idempotencyKey: uuid() };
    const proposal = await post("browser", rest);
    expect(await call(tool, rest)).toMatchObject({ id: proposal.id, status: "pending", url: proposal.url });
    await post("browser/" + proposal.id + "/cancel", {});
    const signin = await call(tool, { ...args, task: "signin", idempotencyKey: uuid() });
    expect(signin.status).toBe("pending");
    expect(signin.url).toBeTruthy();
    await post("browser/" + signin.id + "/cancel", {});
  });
  test("no cross-workspace access or MCP billing authority", async () => {
    const j = await make("cloud");
    expect((await request("browser/" + j.id, undefined, other)).status).toBe(
      404,
    );
    const args = {
      task: j.task,
      mode: "cloud",
      identityId: j.identityId,
      idempotencyKey: uuid(),
    };
    expect((await request("browser", args, other)).status).toBe(403);
    const tool = async (name: string, token: string) =>
      app.request("/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    expect(
      (await (await tool("request_browser_task", other)).json()).result.isError,
    ).toBe(true);
    const result = await (await tool("request_browser_task", owner)).json();
    expect(JSON.parse(result.result.content[0].text).status).toBe("pending");
    expect(
      (await (await tool("approve_browser_task", owner)).json()).error,
    ).toBeDefined();
    await post("browser/" + j.id + "/cancel", {});
    expect(
      (
        await request("browser/" + j.id + "/start", {
          target: j.target,
          task: j.task,
          identityId: j.identityId,
          approveVault: true,
        })
      ).status,
    ).toBe(409);
  });
  test("local registration and fresh login use isolated credentials and encrypted mail", async () => {
    const j = await make("local"),
      path = "exercise/" + j.id;
    const { grant } = await start(j),
      auth = { email: j.email, password: uuid() };
    expect(
      (await request(path, { phase: "signup", ...auth }, other)).status,
    ).toBe(403);
    expect(await post(path, { phase: "signup", ...auth }, grant)).toEqual({
      phase: "verify",
    });
    const [mail] = await post("messages?inbox=" + j.identityId);
    const unread = "messages?page=1&size=8&unread=true&inbox=" + j.identityId;
    expect((await post(unread)).total).toBe(1);
    expect((await post(unread, undefined, other)).total).toBe(0);
    const content = await post("messages/" + mail.id);
    expect((await post(unread)).total).toBe(0);
    expect(
      (await post("messages?page=1&inbox=" + j.identityId)).items[0].readAt,
    ).toBeTruthy();
    const code = /code is (\d{6})/.exec(content.text)![1];
    expect(JSON.stringify(mail)).not.toContain(code);
    expect(await post(path, { phase: "verify", code }, grant)).toEqual({
      phase: "logout",
    });
    expect((await request(path, { phase: "verify", code }, grant)).status).toBe(
      409,
    );
    expect(await post(path, { phase: "logout" }, grant)).toEqual({
      phase: "signin",
    });
    expect(
      (await request(path, { phase: "signin", ...auth }, grant)).status,
    ).toBe(410);
    const fresh = await start(j);
    expect(
      (
        await post(
          path,
          { phase: "signin", ...auth, password: uuid() },
          fresh.grant,
        )
      ).error,
    ).toBeDefined();
    expect(await post(path, { phase: "signin", ...auth }, fresh.grant)).toEqual(
      { phase: "complete" },
    );
    const view = await post("browser/" + j.id);
    expect(view).toMatchObject({
      status: "success",
      phase: "complete",
      retries: 1,
    });
    expect(Object.keys(view.timings).sort()).toEqual([
      "logout",
      "signin",
      "signup",
      "verify",
    ]);
    expect(JSON.stringify(view)).not.toContain(auth.password);
    expect(view.grantHash).toBeUndefined();
    expect(await post("vault")).toEqual([]);
    const [record] = await db.select().from(jobs).where(eq(jobs.id, j.id));
    expect(record.passwordHash).toBeNull();
  });
  test("expired grant cannot start or complete another step", async () => {
    const j = await make("local"),
      { grant } = await start(j);
    await db
      .update(jobs)
      .set({ expiresAt: new Date(0) })
      .where(eq(jobs.id, j.id));
    expect(
      (
        await request(
          "exercise/" + j.id,
          { phase: "signup", email: j.email, password: uuid() },
          grant,
        )
      ).status,
    ).toBe(410);
    expect((await post("browser/" + j.id)).status).toBe("failed");
  });
  test("Local cleanup clears abandoned secrets without a status request", async () => {
    const job = await make("local");
    const { grant } = await start(job);
    await post(
      "exercise/" + job.id,
      {
        phase: "signup",
        email: job.email,
        password: uuid(),
      },
      grant,
    );
    await db
      .update(jobs)
      .set({ expiresAt: new Date(0) })
      .where(eq(jobs.id, job.id));
    const stop = startJobCleanup(db);
    try {
      for (let i = 0; i < 100; i++) {
        const [stored] = await db
          .select()
          .from(jobs)
          .where(eq(jobs.id, job.id));
        if (stored.status === "failed") {
          expect(stored).toMatchObject({
            grantHash: null,
            codeHash: null,
            passwordHash: null,
            expiresAt: null,
            codeUntil: null,
          });
          return;
        }
        await Bun.sleep(20);
      }
      throw Error("Local cleanup did not run");
    } finally {
      stop();
    }
  });
  test("mailboxes are permanent and deleting one cannot cancel its jobs", async () => {
    const job = await make("local");
    await start(job);
    expect((await request("identities/" + job.identityId, undefined, owner, "DELETE")).status).toBe(405);
    expect(await post("browser/" + job.id)).toMatchObject({
      email: job.email, status: "running",
    });
    await post("browser/" + job.id + "/cancel", {});
  });
  test("Cloud list, usage and notices stay scoped and include older pages without private data", async () => {
    const inbox = await allocate();
    const startedAt = new Date();
    const rows = await db.insert(jobs).values(
      Array.from({ length: 23 }, (_, i) => ({
        workspaceId: inbox.workspaceId,
        requestKey: uuid(),
        identityId: inbox.id,
        email: inbox.email,
        mode: "cloud" as const,
        task: "signup" as const,
        target: "https://example.test/private/path",
        status: "failed" as const,
        phase: "signup" as const,
        startedAt: i === 22 ? new Date(0) : startedAt,
        endedAt: startedAt,
        sessions: ["private-session"],
        meter: {
          version: "test",
          calls: [price("signup", { input_tokens: 100, output_tokens: 20 })],
          sessions: [
            { phase: "signup" as const, browser: .01, proxy: .003, mb: 2, pending: i === 0, stopped: true, reconciled: true },
            { phase: "signup" as const, browser: .02, proxy: .002, mb: 1, pending: false, stopped: true, reconciled: true },
          ],
        },
      })),
    ).returning({id: jobs.id});
    try {
      const first = await post("browser/cloud?status=finished");
      const second = await post("browser/cloud?status=finished&page=2");
      expect(first.items).toHaveLength(20);
      expect(second.items.length).toBeGreaterThanOrEqual(3);
      expect(first.items.some((a: BrowserRun) => second.items.some((b: BrowserRun) => a.id === b.id))).toBe(false);
      expect(JSON.stringify(first)).not.toContain("private-session");
      const usage = await post("browser/usage");
      expect(usage).toMatchObject({
        started: 22, failed: 22, plan: "complimentary",
        sessions: 44, modelCalls: 22, pending: false,
        creditsIncluded: null, creditsUsed: 0, creditsRemaining: null,
      });
      expect(usage.daily.reduce((n:number,d:{credits:number})=>n+d.credits,0)).toBe(0);
      expect(first.items[0]).toMatchObject({ credits: 0, creditsWaived: true, pendingCredits: false });
      for(const field of ["model","browser","proxy","total","proxyMb"]) expect(usage).not.toHaveProperty(field);
      expect(first.items[0]).not.toHaveProperty("meter");
      const notices = await post("browser/notifications");
      expect(notices.items.length).toBe(15);
      expect(Object.keys(notices.items[0]).sort()).toEqual(["endedAt", "id", "status", "target","task"]);
      expect(await post("browser/cloud", undefined, other)).toMatchObject({ items: [], total: 0 });
      expect(await post("browser/usage", undefined, other)).toMatchObject({ started: 0, creditsUsed: 0 });
      expect(await post("browser/notifications", undefined, other)).toEqual({ items: [] });
      expect((await request("browser/cloud?page=-1")).status).toBe(400);
    } finally {
      await db.delete(jobs).where(inArray(jobs.id, rows.map(r => r.id)));
    }
  });
  test("Local selects a Forward account before Cloud review, approval and execution", async () => {
    await post("inbox-prefix");
    const [inbox] = (await post("identities?q=forward&page=1")).items;
    const service = "selection.example.test", loginEmail = "shared@example.test";
    for (const email of [loginEmail, "another@example.test"])
      await post("forwarding/sources", { email, services: [service] });
    const save = async (username: string) => {
      const response = await request("vault", {
        identityId: inbox.id, service, loginEmail, username, accountLabel: username,
        password: "test-only-password",
      });
      expect(response.status).toBe(201);
      return response.json();
    };
    const first = await save("One");
    const second = await save("Two");
    const input = { mode: "cloud", identityId: inbox.id, task: "signin",
      website: "https://" + service, idempotencyKey: uuid() };
    expect((await request("browser", input)).status).toBe(409);
    expect((await request("browser", { ...input, accountId: uuid() })).status).toBe(409);
    expect((await request("browser", { ...input, accountId: first.accountId, loginEmail: "another@example.test" })).status).toBe(409);
    const proposal = await post("browser", { ...input, accountId: second.accountId, loginEmail });
    expect(proposal).toMatchObject({ accountId: second.accountId, accountLabel: "Two", email: loginEmail });
    expect((await request("browser", { ...input, accountId: first.accountId })).status).toBe(409);
    await start(proposal);
    const [job] = await db.select().from(jobs).where(eq(jobs.id, proposal.id));
    expect(job.vaultId).toBe(second.id);
    await post("browser/" + proposal.id + "/cancel", {});
    const stale = await post("browser", { ...input, accountId: first.accountId, idempotencyKey: uuid() });
    await db.update(schema.inventory).set({ status: "closed" }).where(eq(schema.inventory.id, first.accountId));
    expect((await request("browser/" + stale.id + "/start", {
      target: stale.target, identityId: inbox.id, task: "signin", approveVault: true,
    })).status).toBe(409);
    const signup = { ...input, task: "signup", idempotencyKey: uuid() };
    expect((await request("browser", signup)).status).toBe(409);
    expect((await request("browser", { ...signup, loginEmail })).status).toBe(409);
    expect((await post("browser", { ...signup, loginEmail: "another@example.test" })).email).toBe("another@example.test");
  });
  test("Forward signups bind the mapped address before review and reject later changes", async () => {
    await post("inbox-prefix");
    const [inbox] = await post("identities?q=forward&page=1").then(page => page.items);
    const input = { task: "signup", mode: "cloud", identityId: inbox.id,
      website: "https://service.example.test/signup", idempotencyKey: uuid() };
    expect((await request("browser", input)).status).toBe(422);
    const services = ["service.example.test"];
    const email = "original@example.test";
    await post("forwarding/sources", {email, services});
    const proposal = await post("browser", input);
    expect(proposal.email).toBe(email);
    await post("forwarding/sources", {email, services: []});
    await post("forwarding/sources", {email:"other@example.test", services});
    expect((await request("browser/" + proposal.id + "/start", {
      target: proposal.target, identityId: inbox.id, task:"signup", approveVault: true,
    })).status).toBe(409);
  });
  test.skipIf(!process.env.CHROMIUM_PATH)(
    "Cloud signup requires a confirmed saved password and immediately closes on external verification",
    async () => {
      for (const flow of ["passwordless", "edited", "code", "captcha", "password"]) {
        const forward = flow === "password";
        const inbox = forward
          ? (await post("identities?q=forward&page=1")).items[0]
          : await allocate();
        if (forward) {
          for (const email of ["new@example.test", "second@example.test"])
            await post("forwarding/sources", { email, services: ["fixture.invalid"] });
        }
        const proposal = await post("browser", {
          ...(forward ? { loginEmail: "second@example.test" } : {}),
          identityId: inbox.id,
          task: "signup",
          mode: "cloud",
          website: "https://fixture.invalid/signup",
          idempotencyKey: uuid(),
        });
        await start(proposal);
        const pool = worker(db, kek, config);
        const job = (await pool.claim())!;
        expect(job.id).toBe(proposal.id);
        if (flow === "code") {
          for (const code of ["012345", "123456"]) {
            const id = uuid();
            await db.insert(schema.messages).values({
              id,
              identityId: inbox.id,
              deliveryId: uuid(),
              receivedAt: new Date(),
              sender: "mail@fixture.invalid",
              fromAddress: "mail@fixture.invalid",
              subject: "Verification code",
              truncated: false,
              ...(await encryptValue(
                kek,
                job.workspaceId,
                id,
                "Your code is " + code,
                "message",
              )),
            });
          }
        }
        const browser = await chromium.launch({
          executablePath: process.env.CHROMIUM_PATH,
        });
        const page = await browser.newPage({ serviceWorkers: "block" });
        let stopped = 0;
        let acceptedUpdate = false;
        page.on("console", message => {
          if (message.text() === "accepted update") acceptedUpdate = true;
        });
        try {
          await page.route("**/*", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: `<form><input type="email">
              ${flow !== "passwordless" ? '<input type="password">' : ""}
              ${flow === "password" ? `
                <label><input type="checkbox" required disabled id="terms">I agree to the Terms of Service</label>
                <label><input type="checkbox" required>I acknowledge the Privacy Policy</label>
                <label><input type="checkbox" id="offers">Receive special offers</label>
              ` : ""}
              <button>Create account</button></form><script>
                const form = document.querySelector('form');
                if ('${flow}' === 'password') form.querySelector('[type=email]').oninput =
                  () => { document.querySelector('#terms').disabled = false; };
                if ('${flow}' === 'edited') form.querySelector('[type=password]').oninput =
                  e => { e.target.value = 'changed'; };
                form.onsubmit = event => {
                  event.preventDefault();
                  if (document.querySelector('#offers')?.checked) return;
                  const email = form.querySelector('[type=email]').value;
                  window.finish = () => { form.innerHTML = '<p>'+email+'</p><button>Logout</button>'; };
                  if ('${flow}' === 'captcha') form.innerHTML = '<h1>Verify you are human</h1>';
                  else if ('${flow}' === 'code') form.innerHTML = '<input name="otp">';
                  else window.finish();
                  if ('${flow}' === 'password') {
                    const dialog = document.createElement('dialog');
                    dialog.innerHTML = '<h2>Revised Privacy Policy</h2><button>Accept</button>';
                    document.body.append(dialog);
                    dialog.querySelector('button').onclick = () => {
                      console.log('accepted update');
                      dialog.close();
                    };
                    dialog.showModal();
                  }
                };
              </script>`,
            }),
          );
          const provider = providers(config, async (_, init) => {
            if (init.method === "POST") return Response.json({id: uuid(), cdpUrl: "wss://fixture.invalid"});
            if (init.method === "PATCH") stopped++;
            return Response.json({status: "stopped", browserCost: 0, proxyCost: 0, proxyUsedMb: 0});
          });
          const agent = worker(db, kek, { ...config, credentialKek }, {
            ...provider,
            decide: async (phase, controls) => ({
              action: controls[0],
              reason: undefined,
              usage: price(phase, { input_tokens: 10, output_tokens: 1 }),
            }),
          }, d => drive(d, async () => browser));
          await agent.processJob(job);
          const result = await post("browser/" + job.id);
          expect(result).not.toHaveProperty("trace");
          const traces = await post("admin/failed-traces?id=" + job.id);
          if (flow === "password") {
            expect(traces.items).toEqual([]);
            const [saved] = await db.select().from(jobs).where(eq(jobs.id, job.id));
            expect(saved.meter.trace).toBeUndefined();
          } else {
            const [failure] = traces.items;
            expect(failure.owner).toBe(true);
            expect(failure.trace.events.at(-1).event).toBe("Worker failed");
            expect(failure.trace.events.find((e: any) => e.event === "Model decision").action).toBe("fill email");
            expect(JSON.stringify(failure)).not.toContain(job.email);
            expect(JSON.stringify(failure)).not.toContain("wss://");
            if (flow === "captcha") {
              expect(result.reason).toContain("CAPTCHA");
              expect(failure.trace.events).toContainEqual(expect.objectContaining({ event: "CAPTCHA required" }));
            }
            if (flow === "edited") expect(failure.trace.events).toContainEqual(expect.objectContaining({
              event: "Signup form", result: "mismatch",
            }));
          }
          expect(stopped).toBe(1);
          expect(result.status).toBe(flow === "password" ? "success" : "failed");
          expect(result.credentialSaved).toBe(flow === "password");
          expect(acceptedUpdate).toBe(flow === "password");
          if (flow === "code") expect(result.reason).toContain("verification code");
          if (flow === "code") {
            const unread = await post(
              "messages?page=1&unread=true&inbox=" + inbox.id,
            );
            expect(unread.total).toBe(2);
          }
          const entries = await db
            .select()
            .from(schema.vaultEntries)
            .where(and(eq(schema.vaultEntries.identityId, inbox.id),
              eq(schema.vaultEntries.serviceKey, "fixture.invalid")));
          if (forward) {
            expect(entries[0].slot).toBe(job.id);
            const retry = await post("browser", {
              mode: job.mode, task: job.task, website: job.target, identityId: inbox.id,
              loginEmail: job.email, idempotencyKey: job.requestKey,
            });
            expect(retry.id).toBe(job.id);
            const [saved] = await db.select().from(schema.inventory).where(eq(schema.inventory.slot, job.id));
            expect(saved).toMatchObject({ status: "active", loginEmail: "second@example.test" });
          }
          expect(entries.length).toBe(flow === "password" ? 1 : 0);
        } finally {
          await browser.close();
          await db.delete(schema.vaultEntries).where(and(
            eq(schema.vaultEntries.identityId, inbox.id), eq(schema.vaultEntries.serviceKey, "fixture.invalid"),
          ));
          await db.delete(jobs).where(eq(jobs.id, job.id));
        }
      }
    },
    45000,
  );
  test.skipIf(!process.env.CHROMIUM_PATH)(
    "Cloud signup verifies fresh challenges across sites, requires server confirmation and never traces codes",
    async () => {
      for (const flow of ["auto", "manual", "ambiguous", "rejected", "navigation", "unconfirmed", "split"]) {
        const domain = flow === "split" ? "example.org" : "wavedash.com";
        const otp = flow === "auto" ? "QWERT" : "0AB4C";
        const footer = flow === "auto" ? "\nIf you didn't just try to sign up or sign in to Wavedash, you can safely ignore this email." : "";
        let verificationCalls = 0;
        const inbox = await allocate();
        const proposal = await post("browser", {
          identityId: inbox.id, mode: "cloud", task: "signup",
          website: "https://" + domain + "/auth/sign-up", idempotencyKey: uuid(),
        });
        await start(proposal);
        const provider = providers(config, async (url, init) => {
          if (url.endsWith("/responses")) {
            verificationCalls++;
            const request = JSON.parse(String(init.body));
            expect(request).toMatchObject({ model: "gpt-6-luna", store: false });
            expect(JSON.parse(request.input)).toEqual({
              phase: "verify", email: { subject: "Your verification code: " + otp, text: "Enter " + otp + " to verify" + footer },
            });
            return Response.json({
              status: "completed", usage: { input_tokens: 45, output_tokens: 12 },
              output: [{ type: "message", content: [{ type: "output_text",
                text: JSON.stringify({ action: "fill code", code: otp }) }] }],
            });
          }
          return init.method === "POST" ? Response.json({ id: uuid(), cdpUrl: "wss://fixture.invalid" })
            : Response.json({ status: "stopped", browserCost: 0, proxyCost: 0, proxyUsedMb: 0 });
        });
        let attempts = 0;
        const pool = worker(db, kek, { ...config, credentialKek }, {
          ...provider,
          decide: async (phase, controls) => ({
            action: controls[0], reason: undefined,
            usage: price(phase, { input_tokens: 1, output_tokens: 1 }),
          }),
        }, d => drive(d, async () => {
          const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
          const page = await browser.newPage({ serviceWorkers: "block" });
          const deliver = async (code: string, receivedAt = new Date()) => {
            const id = uuid();
            await db.insert(schema.messages).values({
              id, identityId: inbox.id, deliveryId: uuid(), receivedAt,
              sender: "bounce@example.test", fromAddress: "team@updates." + domain,
              subject: "Your verification code: " + code, truncated: false,
              ...(await encryptValue(kek, d.job.workspaceId, id, "Enter " + code + " to verify" + footer, "message")),
            });
          };
          await deliver("OLD00", new Date(0));
          await page.route("**/*", async route => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            if (path === "/auth/signup") {
              if (flow === "auto") {
                // The verification form appears before the inbox receives mail.
                setTimeout(() => void deliver(otp), 1000);
              } else await deliver(otp);
              if (flow === "ambiguous") await deliver("2DEF0");
              return route.fulfill({ json: {} });
            }
            if (path === "/auth/verify") {
              attempts++;
              if (flow === "navigation" || flow === "unconfirmed") return route.fulfill({ body: "" });
              const valid = request.postData() === "code=" + otp && flow !== "rejected";
              return route.fulfill({ json: valid ? { type: "redirect", status: 303, location: "/" } :
                { type: "failure", status: 400 } });
            }
            return route.fulfill({ contentType: "text/html", body: `
              <form><input name=email><input type=password><button>Create account</button></form>
              <script>
              const form = document.querySelector('form');
              if ('${flow}' === 'split') {
                form.innerHTML = '<button type=button>Continue with email</button>';
                form.firstChild.onclick = () => {
                  form.innerHTML = '<input aria-label="Email address"><input required name=username><button type=button>Next</button>';
                  form.lastChild.onclick = () => {
                    if (!form.elements[0].value || !form.elements[1].value) return;
                    form.innerHTML = '<input type=password><button>Register</button>';
                  };
                };
              }
              form.onsubmit = async e => {
                e.preventDefault();
                await fetch('/auth/signup',{method:'POST'});
                form.innerHTML='<input name=code autocomplete=one-time-code>'.repeat('${flow}' === 'split' ? 5 : 1)+'<button>Verify email</button>';
                const input = form.querySelector('input');
                form.onsubmit = async event => {
                  event.preventDefault();
                  const value = Array.from(form.querySelectorAll('input')).map(el => el.value).join('');
                  await fetch('/auth/verify', {method:'POST',body:'code='+value});
                  form.remove();
                  if ('${flow}' === 'navigation') document.body.innerHTML = '<button>Account menu</button>';
                };
                if ('${flow}' === 'auto') input.oninput = () => { if (input.value.length === 5) form.requestSubmit() };
              };
              </script>` });
          });
          return browser;
        }));
        const job = (await pool.claim())!;
        expect(job.id).toBe(proposal.id);
        await pool.processJob(job);
        const result = await post("browser/" + job.id);
        const success = flow === "auto" || flow === "manual" || flow === "navigation" || flow === "split";
        expect(result.status).toBe(success ? "success" : "failed");
        expect(result.credentialSaved).toBe(success);
        expect(attempts).toBe(flow === "ambiguous" ? 0 : 1);
        expect(verificationCalls).toBe(flow === "ambiguous" ? 0 : 1);
        const report = await post("admin/failed-traces?id=" + job.id);
        expect(JSON.stringify(report)).not.toMatch(/0AB4C|QWERT|2DEF0|OLD00|@eachid.email|safely ignore/);
        if (!success) expect(report.items[0].phase).toBe("verify");
      }
    }, 90000,
  );
  test.skipIf(!process.env.CHROMIUM_PATH)(
    "three Cloud signups fill custom birthday dropdowns in fresh browsers and leave sign-in alone",
    async () => {
      const { results } = await post("inboxes/provision", {
        service: "accounts.example.test", count: 3, reuse: false, idempotencyKey: uuid(),
      });
      const launches: { metadata: { job: string }; proxyCountryCode: string }[] = [];
      const stopped: string[] = [];
      const modelActions: string[] = [];
      const provider = providers(config, async (url, init) => {
        if (init.method === "POST") {
          launches.push(JSON.parse(String(init.body)));
          return Response.json({ id: uuid(), cdpUrl: "wss://fixture.invalid" });
        }
        if (init.method === "PATCH") stopped.push(url);
        return Response.json({ status: "stopped", browserCost: 0, proxyCost: 0, proxyUsedMb: 0 });
      });
      const agent = worker(db, kek, { ...config, credentialKek }, {
        ...provider,
        decide: async (phase, controls) => {
          // Reproduce the stop after the second password fill if signup is sent to the model.
          modelActions.push(controls[0]);
          return {
            action: controls[0] === "click signup" ? "stop" : controls[0],
            reason: undefined,
            usage: price(phase, { input_tokens: 1, output_tokens: 1 }),
          };
        },
      }, d => drive(d, async () => {
        const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
        const page = await browser.newPage({ serviceWorkers: "block" });
        await page.route("**/*", route => route.fulfill({
          contentType: "text/html",
          body: `${d.job.task === "signup" ? '<button type="button" onclick="document.querySelector(\'form\').hidden=false">Sign up</button><form hidden>' : '<form>'}
            <input type="email" required><input type="password" required>
            ${d.job.task === "signup" ? `
              <input type="password" name="confirmPassword" required>
              <fieldset><legend>Birthday</legend>
                ${["Month", "Day", "Year"].map(part =>
                  '<button type="button" role="combobox" aria-label="' + part + '" data-placeholder>' + part + '</button>'
                ).join("")}
              </fieldset>
              <button type="button" role="checkbox" aria-checked="false" id="terms"
                onclick="this.setAttribute('aria-checked','true')"></button>
              <label for="terms">I agree to the <a href="/terms">Terms of Service</a>
                and acknowledge the <a href="/privacy">Privacy Policy</a></label>
              <button type="submit" disabled>Create account</button>
            ` : '<input type="date" name="birthday"><button>Sign in</button>'}</form>
            <script>
              const form = document.querySelector('form');
              const selected = {};
              const months = 'January February March April May June July August September October November December'.split(' ');
              for (const trigger of form.querySelectorAll('[role=combobox]')) {
                trigger.onclick = () => {
                  const part = trigger.ariaLabel;
                  const list = document.createElement('div');
                  list.role = 'listbox';
                  const days = new Date(Date.UTC(selected.Year, selected.Month, 0)).getUTCDate();
                  const values = part === 'Month' ? months : part === 'Year'
                    ? Array.from({length:16}, (_, i) => 2005 - i)
                    : Array.from({length:days}, (_, i) => i + 1);
                  for (const value of values) {
                    const item = document.createElement('div');
                    item.role = 'option';
                    item.textContent = value;
                    item.onclick = () => {
                      selected[part] = part === 'Month' ? months.indexOf(value) + 1 : value;
                      trigger.textContent = value;
                      trigger.removeAttribute('data-placeholder');
                      list.remove();
                      if (selected.Year && selected.Month && selected.Day)
                        form.querySelector('[type=submit]').disabled = false;
                    };
                    list.append(item);
                  }
                  document.body.append(list);
                };
              }
              if (!localStorage.getItem("used")) form.onsubmit = event => {
                event.preventDefault();
                if (form.querySelector('[name=birthday]')?.value) return;
                if (form.querySelector('#terms[aria-checked=false]')) return;
                localStorage.setItem("used", "1");
                form.innerHTML = '<p>' + form.elements[0].value + '</p><button>Logout</button>';
              };
            </script>`,
        }));
        return browser;
      }));
      const ids = [];
      for (const [index, inbox] of [...results, results[0]].entries()) {
        const task = index === 3 ? "signin" : "signup";
        const args = {
          mode: "cloud", task, identityId: inbox.id, idempotencyKey: uuid(),
          website: "https://accounts.example.test/" + task,
        };
        const proposal = await post("browser", args);
        ids.push(proposal.id);
        expect(proposal.status).toBe("pending");
        await start(proposal);
        const job = (await agent.claim())!;
        expect(job.id).toBe(proposal.id);
        modelActions.length = 0;
        await agent.processJob(job);
        expect(modelActions).toEqual(task === "signup"
          ? ["open signup", "fill email", "fill password", "fill password"]
          : ["fill email", "fill password", "click signin"]);
        expect(await post("browser", args)).toMatchObject({
          id: job.id, status: "success", credentialSaved: task === "signup" ? true : null,
        });
      }
      expect(new Set(ids).size).toBe(4);
      expect(launches.map(body => body.metadata.job)).toEqual(ids);
      expect(new Set(stopped).size).toBe(4);
      for (const body of launches) {
        expect(body).not.toHaveProperty("profileId");
        expect(body).toMatchObject({ proxyCountryCode: config.proxyCountry, solveCaptchas: false });
      }
    }, 45000,
  );
  test("old external proposals cannot be approved and stale jobs cannot be claimed", async () => {
    const inbox = await allocate();
    const agent = worker(db, kek, config, providers(config, async () => {
      throw Error("Unexpected provider request");
    }));
    for (const task of ["signup", "signin"] as const) {
      const [job] = await db.insert(jobs).values({
        workspaceId: inbox.workspaceId, requestKey: uuid(), identityId: inbox.id,
        email: inbox.email, mode: "cloud", task, target: "https://example.test/",
        status: "pending", phase: task,
        meter: { version: "test", calls: [], sessions: [] },
      }).returning();
      expect((await request("browser/" + job.id + "/start", {
        target: job.target, task, identityId: inbox.id, approveVault: true,
      })).status).toBe(410);
      await db.update(jobs).set({ status: "queued", queuedAt: new Date() }).where(eq(jobs.id, job.id));
      expect(await agent.claim()).toBeUndefined();
      await post("browser/" + job.id + "/cancel", {});
    }
  });
  test.skipIf(!process.env.CHROMIUM_PATH)(
    "two offline browser fixtures finish one metered journey with a fake model",
    async () => {
      const j = await make("cloud");
      await start(j);
      let opened = 0,
        closed = 0;
      const mock = providers(config, async (url, init) => {
        if (url.endsWith("/responses")) {
          const { controls } = JSON.parse(JSON.parse(String(init.body)).input);
          return Response.json({
            usage: { input_tokens: 100, output_tokens: 20 },
            output: [
              {
                type: "message",
                content: [{ text: JSON.stringify({ action: controls[0] }) }],
              },
            ],
          });
        }
        if (init.method === "POST") {
          opened++;
          return Response.json({ id: uuid(), cdpUrl: "wss://fixture.invalid" });
        }
        if (init.method === "PATCH") closed++;
        return Response.json({
          status: "stopped",
          browserCost: "0.001",
          proxyCost: "0.004",
          proxyUsedMb: "0.8",
        });
      });
      const agent = worker(db, kek, config, mock, async (d) =>
        drive(
          d,
          async () => {
            const browser = await chromium.launch({
              executablePath: process.env.CHROMIUM_PATH,
            });
            const page = await browser.newPage({ serviceWorkers: "block" });
            // Intercept every page request. No provider, model, production app or Clerk traffic.
            await page.route("**/*", async (route) => {
              const u = new URL(route.request().url());
              if (u.pathname === "/fixture") {
                const { grant, body } = route.request().postDataJSON();
                const response = await request("exercise/" + j.id, body, grant);
                return route.fulfill({ json: await response.json() });
              }
              if (u.pathname !== "/benchmark") return route.abort();
              return route.fulfill({
                contentType: "text/html",
                body: `<form></form><script>
         const {grant,phase}=JSON.parse(sessionStorage.getItem('exercise:'+new URLSearchParams(location.search).get('id')));
         const form=document.querySelector('form');
         function render(step){
           const label={signup:'Create account',verify:'Verify email',logout:'Sign out',signin:'Sign in'}[step];
           form.innerHTML=(step==='verify'?'<input name="code" autocomplete="one-time-code">':step==='logout'?'':'<input type="email" name="email"><input type="password" name="password">')+'<button>'+label+'</button>';
           form.onsubmit=async event=>{
            event.preventDefault();
            const body={phase:step,...Object.fromEntries(new FormData(form))};
            const res=await fetch('/fixture',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({grant,body})});
            render((await res.json()).phase)
           }
         }
         render(phase);
        </script>`,
              });
            });
            return browser;
          },
        ),
      );
      await agent.processJob((await agent.claim())!);
      const view = await post("browser/" + j.id);
      expect(view.status).toBe("success");
      expect([opened, closed]).toEqual([2, 2]);
      expect(view).not.toHaveProperty("meter");
      expect(
        (await post("messages?page=1&unread=true&inbox=" + j.identityId)).total,
      ).toBe(0);
      expect(view.credits).toBe(2);
    },
    30000,
  );
  test("a blocked task fails and closes with no private browser handoff", async () => {
    const j = await make("cloud");
    await start(j);
    let closed = 0;
    const mock = providers(config, async (_url, init) => {
      if (init.method === "POST")
        return Response.json({ id: uuid(), cdpUrl: "wss://example.invalid" });
      if (init.method === "PATCH") closed++;
      return Response.json({
        status: "stopped",
        browserCost: ".001",
        proxyCost: "0",
        proxyUsedMb: "0",
      });
    });
    const path = "browser/" + j.id;
    const agent = worker(db, kek, config, mock, async (d) =>
      d.session("signup", async () => {
        throw new TaskFailed("Private challenge required");
      }),
    );
    await agent.processJob((await agent.claim())!);
    expect(await post(path)).toMatchObject({ status: "failed", reason: "Private challenge required" });
    expect((await request(path + "/handoff", { resume: true })).status).toBe(404);
    expect(closed).toBe(1);
  });
  test("a lost allocation is reconciled by job metadata without another POST", async () => {
    const job = await make("cloud");
    await start(job);
    const id = uuid();
    let visible = false,
      metered = false,
      creates = 0,
      stops = 0;
    const mock = providers(config, async (url, init) => {
      if (init.method === "POST") {
        creates++;
        throw Error("response lost");
      }
      if (url.includes("?")) {
        expect(new URL(url).searchParams.getAll("metadata")).toEqual([
          "job=" + job.id,
          "phase=signup",
        ]);
        return Response.json({
          items: visible
            ? [
                { id: uuid(), metadata: { job: uuid(), phase: "signup" } },
                { id, metadata: { job: job.id, phase: "signup" } },
              ]
            : [],
        });
      }
      expect(url.endsWith(id)).toBe(true);
      if (init.method === "PATCH") stops++;
      return Response.json({
        status: "stopped",
        browserCost: "0.001",
        proxyCost: metered ? "0.002" : "0",
        proxyUsedMb: metered ? "0.4" : "0",
      });
    });
    const w = worker(db, kek, config, mock);
    await w.processJob((await w.claim())!);
    visible = true;
    await w.recover();
    expect(await post("browser/" + job.id)).toMatchObject({credits: 0, creditsWaived: true, pendingCredits: false});
    const [recovering] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(recovering.meter.sessions.some(s => s.pending)).toBe(true);
    metered = true;
    await db
      .update(jobs)
      .set({ endedAt: new Date(Date.now() - 60000) })
      .where(eq(jobs.id, job.id));
    await w.recover();
    const result = await post("browser/" + job.id);
    expect(result.status).toBe("failed");
    expect(result.pendingCredits).toBe(false);
    expect([creates, stops]).toEqual([1, 1]);
  });
  test("a verified subscription is unique and revocation prevents queued execution", async () => {
    const subject = "user_" + uuid(),
      second = "user_" + uuid();
    const id = "user_" + uuid();
    let active = true,
      launched = false;
    const billing = {
      match: async () => id,
      renewal: async () => ({
        cardLast4: "1234", manageUrl: "https://whop.com/billing/manage/example",
        periodEnd: null, nextPaymentAt: null, cancelAtPeriodEnd: null,
      }),
      active: async (value: string) => active && value === id,
      checkout: "https://whop.com/checkout/fixture/",
    };
    const paid = createApp({
      db,
      credentialKek: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]),
      kek,
      billing,
      cloudUsers: config.users,
      ingestSecret: uuid(),
      origins: ["https://eachid.dev"],
      authenticate: async (r) => ({
        userId: r.headers.get("Authorization")!.slice(7),
      }),
    });
    const link = (user: string) =>
      paid.request("/v1/browser/subscription", {
        method: "POST",
        headers: { Authorization: "Bearer " + user },
      });
    const where = inArray(workspaces.clerkUserId, [subject, second]);
    try {
      expect((await request("browser/subscription", {}, subject)).status).toBe(
        503,
      );
      expect(await (await link(subject)).json()).toEqual({
        active: true,
        linked: true,
      });
      expect((await link(second)).status).toBe(409);
      const usage = async (query: string) => (await paid.request("/v1/browser/usage" + query, {
        headers: { Authorization: "Bearer " + subject },
      })).json();
      expect(await usage("")).toMatchObject({ cardLast4: null, manageUrl: null });
      expect(await usage("?details=billing")).toMatchObject({
        cardLast4: "1234", manageUrl: "https://whop.com/billing/manage/example",
      });
      const [account] = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.clerkUserId, subject));
      const [row] = await db
        .insert(jobs)
        .values({
          workspaceId: account.id,
          requestKey: uuid(),
          identityId: uuid(),
          email: "fixture@example.test",
          mode: "cloud",
          task: "benchmark",
          target: "https://eachid.dev/benchmark",
          status: "queued",
          phase: "signup",
          meter: { version: "test", calls: [], sessions: [] },
          queuedAt: new Date(),
        })
        .returning();
      const queue = worker(
        db,
        kek,
        { ...config, billing },
        providers(config, async () => {
          throw Error("Unexpected provider request");
        }),
        async () => {
          launched = true;
        },
      );
      const claimed = await queue.claim();
      expect(claimed?.id).toBe(row.id);
      active = false;
      await queue.processJob(claimed!);
      expect(launched).toBe(false);
      const [finished] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, row.id));
      expect(finished.status).toBe("failed");
      expect(finished.reason).toContain("subscription");
      // Even if an earlier request was approved before reaching the limit,
      // exhausting this month's paid credits must prevent the next launch.
      active = true;
      const [queued] = await db.insert(jobs).values({
        workspaceId: account.id,
        requestKey: uuid(),
        identityId: uuid(),
        email: "fixture@example.test",
        mode: "cloud",
        task: "benchmark",
        target: "https://eachid.dev/benchmark",
        status: "queued",
        phase: "signup",
        meter: { version: "test", calls: [], sessions: [] },
        queuedAt: new Date(),
      }).returning();
      await db.update(jobs).set({
        status: "success",
        meter: {
          version: "test", calls: [],
          sessions: [{ phase: "signup", browser: 1.801, proxy: .19, mb: 1, pending: false }],
        },
      }).where(eq(jobs.id, row.id));
      const metering = async () => (await paid.request("/v1/browser/usage", {
        headers: { Authorization: "Bearer " + subject },
      })).json();
      expect(await metering()).toMatchObject({
        plan: "active", creditsIncluded: 200, creditsUsed: 200, creditsRemaining: 0,
      });
      const next = (await queue.claim())!;
      expect(next.id).toBe(queued.id);
      await queue.processJob(next);
      const [stopped] = await db.select().from(jobs).where(eq(jobs.id, next.id));
      expect(stopped.status).toBe("failed");
      expect(stopped.reason).toContain("credits used up");
      expect(launched).toBe(false);
      await db.update(jobs).set({ status: "cancelled" }).where(eq(jobs.id, row.id));
      expect(await metering()).toMatchObject({creditsUsed: 0, creditsRemaining: 200, cancelled: 1});
      await db.update(jobs).set({startedAt: new Date(0)}).where(eq(jobs.id, row.id));
      expect(await metering()).toMatchObject({creditsUsed: 0, creditsRemaining: 200});
    } finally {
      await db.delete(workspaces).where(where);
    }
  });
  test("two replicas share ten slots, skip busy users and start the next eligible user", async () => {
    const users = Array.from({ length: 11 }, () => "user_" + uuid());
    const accounts = await db
      .insert(workspaces)
      .values(users.map((clerkUserId) => ({ clerkUserId })))
      .returning();
    const pool = { ...config, users, concurrency: 10 };
    const mock = providers(pool, async () => {
      throw Error("Unexpected provider request");
    });
    const replicas = [worker(db, kek, pool, mock), worker(db, kek, pool, mock)];
    try {
      const enqueue = async (
        n: number,
        order: number,
        target = "https://eachid.dev/benchmark",
      ) => {
        const [row] = await db
          .insert(jobs)
          .values({
            workspaceId: accounts[n].id,
            requestKey: uuid(),
            identityId: uuid(),
            email: "fixture@example.test",
            mode: "cloud",
            task: target.endsWith("/benchmark") ? "benchmark" : "signup",
            target,
            status: "queued",
            phase: "signup",
            queuedAt: new Date(1000 * order),
            meter: { version: "test", calls: [], sessions: [] },
          })
          .returning();
        return row;
      };
      const first = await enqueue(0, 1);
      const next = await enqueue(0, 2);
      const later = await enqueue(0, 3);
      for (let i = 1; i <= 9; i++) await enqueue(i, i + 3);
      const last = await enqueue(10, 14);
      const claimed = (
        await Promise.all(
          Array.from({ length: 14 }, (_, i) => replicas[i % 2].claim()),
        )
      ).filter((x) => !!x);
      expect(claimed.length).toBe(10);
      expect(new Set(claimed.map((j) => j.workspaceId)).size).toBe(10);
      expect(claimed.map((j) => j.id)).toContain(first.id);
      expect(claimed.map((j) => j.id)).not.toContain(last.id);
      await db
        .update(jobs)
        .set({ status: "paused" })
        .where(eq(jobs.id, first.id));
      expect(await replicas[0].claim()).toBeUndefined();
      const free = async (id: string) => {
        await db
          .update(jobs)
          .set({ status: "cancelled", lease: null, leaseUntil: null })
          .where(eq(jobs.id, id));
      };
      await free(claimed.find((j) => j.id !== first.id)!.id);
      expect((await replicas[1].claim())?.id).toBe(last.id);
      await db
        .update(jobs)
        .set({ status: "cancelled" })
        .where(eq(jobs.id, first.id));
      expect(await replicas[1].claim()).toBeUndefined();
      await free(first.id);
      expect((await replicas[0].claim())?.id).toBe(next.id);
      await free(next.id);
      expect((await replicas[1].claim())?.id).toBe(later.id);
      await db.delete(jobs).where(
        inArray(
          jobs.workspaceId,
          accounts.map((a) => a.id),
        ),
      );
      await enqueue(1, 1, "https://example.org/join");
      await enqueue(2, 2, "https://example.org/register");
      const benchmark = await enqueue(1, 3);
      expect((await replicas[0].claim())?.id).toBe(benchmark.id);
      expect(await replicas[1].claim()).toBeUndefined();
    } finally {
      await db.delete(workspaces).where(inArray(workspaces.clerkUserId, users));
    }
  });
  test("one browser per user across inboxes, including uncertain shutdown, with Local unblocked", async () => {
    const earlierProposal = await make("cloud");
    const approvedFirst = await make("cloud");
    const cancelled = await make("cloud");
    await start(approvedFirst);
    await start(cancelled);
    await start(earlierProposal);
    const pool = { ...config, concurrency: 10 };
    let confirmed = false,
      created = 0;
    const mock = providers(pool, async (_url, init) => {
      if (init.method === "POST") {
        created++;
        return Response.json({ id: uuid(), cdpUrl: "wss://example.invalid" });
      }
      return Response.json({
        status: confirmed ? "stopped" : "active",
        browserCost: 0,
        proxyCost: 0,
        proxyUsedMb: 0,
      });
    });
    const w = worker(db, kek, pool, mock, async (d) => {
      await d.session("signup", async () => {});
      await d.session("signin", async () => {});
    });
    const job = await w.claim();
    expect(job?.id).toBe(approvedFirst.id);
    expect(await w.claim()).toBeUndefined();
    expect((await post("browser/" + earlierProposal.id)).status).toBe("queued");
    await post("browser/" + cancelled.id + "/cancel", {});
    const locals = await Promise.all([make("local"), make("local")]);
    for (const j of locals) expect((await start(j)).grant).toBeTruthy();
    await w.processJob(job!);
    expect(created).toBe(1);
    expect(await w.claim()).toBeUndefined();
    confirmed = true;
    await w.recover();
    expect((await w.claim())?.id).toBe(earlierProposal.id);
    expect(await w.claim()).toBeUndefined();
    await db
      .update(jobs)
      .set({ status: "cancelled", lease: null, leaseUntil: null })
      .where(eq(jobs.id, earlierProposal.id));
    for (const j of locals) await post("browser/" + j.id + "/cancel", {});
  });
  test("leases bound concurrency, failures close sessions and interrupted jobs never resubmit", async () => {
    const a = await make("cloud"),
      b = await make("cloud");
    await start(a);
    await start(b);
    let stops = 0;
    const mock = providers(config, async (_url, init) => {
      if (init.method === "POST")
        return Response.json({ id: uuid(), cdpUrl: "wss://example.invalid" });
      if (init.method === "PATCH") stops++;
      return Response.json({
        status: "stopped",
        browserCost: "0.001",
        proxyCost: "0.004",
        proxyUsedMb: "0.8",
      });
    });
    const w = worker(db, kek, config, mock, async (d) =>
      d.session("signup", async () => {
        throw Error("sensitive provider text");
      }),
    );
    const claimed = await w.claim();
    expect(claimed?.id).toBe(a.id);
    expect(await w.claim()).toBeUndefined();
    await w.processJob(claimed!);
    expect(stops).toBe(1);
    const failed = await post("browser/" + a.id);
    expect(failed.status).toBe("failed");
    expect(failed.credits).toBe(0);
    expect(failed.creditsWaived).toBe(true);
    expect(JSON.stringify(failed)).not.toContain("sensitive provider text");
    expect(failed).not.toHaveProperty("meter");
    expect((await w.claim())?.id).toBe(b.id);
    await db
      .update(jobs)
      .set({ leaseUntil: new Date(0) })
      .where(eq(jobs.id, b.id));
    await w.recover();
    expect((await post("browser/" + b.id)).reason).toBe("Interrupted worker");
    expect(await w.claim()).toBeUndefined();
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, inArray, or } from "drizzle-orm";
import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { loadBotKey, createBotIdentity } from "./web-bot-auth";
import { createApp } from "./app";
import { classifyLegacyMail } from "./mail-filter";
import { outlookDigest } from "./outlook";
import { Hono } from "hono";
import type { AppEnv } from "./types";
import { checkDueDomains, domainRoutes, routeValue } from "./domains";
import { encryptValue, importVaultKey } from "./crypto";
import * as schema from "./schema";
import { deliverNext } from "./webhooks";
import { verifyWebhook } from "../../../packages/sdk/index";

const { domains, identities, messages, vaultEntries, workspaces } = schema;
const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)("Postgres workspace API", () => {
  const suffix = crypto.randomUUID();
  const owner = `org_test_a_${suffix}`;
  const other = `org_test_b_${suffix}`;
  const hostname = `${suffix}.example.test`;
  const address = `inbox@${hostname}`;
  const ingestSecret = crypto.randomUUID();
  const sql = postgres(testUrl ?? "", { max: 2 });
  const db = drizzle(sql, { schema });
  let app: ReturnType<typeof createApp>;
  let vaultKey: CryptoKey;
  const github = new Map<string, string>();
  const request = (
    path: string,
    token: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = { "X-EachID-Workspace": "organization" },
  ) =>
    app.request(path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    const options = {
      migrationsFolder: fileURLToPath(
        new URL("../migrations/", import.meta.url),
      ),
    };
    await migrate(db, options);
    await migrate(db, options);
    vaultKey = await importVaultKey(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"));
    app = createApp({
      db,
      githubUsername: async userId => github.get(userId) ?? null,
      origins: ["https://eachid.example"],
      frontendOrigin: "https://eachid.example",
      outlook: { clientId: "test-app", clientSecret: "test-only" },
      kek: vaultKey,
      ingestSecret,
      mcpAuth: {
        resource:"https://api.eachid.dev/mcp",
        issuer:"https://clerk.example.test",
        verify: async token => {
          if(!token.startsWith("mcp-"))return null;
          const [actor,...scopes] = token.slice(4).split(",");
          return {userId:actor+"-"+suffix,scopes,clientId:"test-client",id:"test-grant"};
        },
      },
      authenticate: async (r) => {
        const token = r.headers.get("Authorization")?.slice(7);
        if (token === "member") return { userId: "member-" + suffix, orgId: owner, orgRole: "org:member" };
        if (token === "no-org") return { userId: "owner-" + suffix, orgId: null, orgRole: null };
        if (token === "stale-other") return { userId: "other-" + suffix, orgId: null, orgRole: null };
        if (token === "owner" || token === "other" || token === "lime" || token === "alex")
          return {
            userId: token + "-" + suffix,
            orgId: token === "owner" ? owner : other,
            orgRole: "org:admin",
            recentlyVerified: true,
            domainVerified: true,
          };
        return null;
      },
    });
  });

  afterAll(async () => {
    try {
      const ownWorkspace = or(inArray(workspaces.clerkOrganizationId, [owner, other]),
        inArray(workspaces.clerkUserId, ["owner-" + suffix, "member-" + suffix, "other-" + suffix, "lime-" + suffix, "alex-" + suffix]));
      const ids = db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(ownWorkspace);
      await db
        .delete(vaultEntries)
        .where(inArray(vaultEntries.workspaceId, ids));
      await db.delete(identities).where(inArray(identities.workspaceId, ids));
      await db.delete(schema.inboxPrefixes).where(inArray(schema.inboxPrefixes.workspaceId, ids));
      await db.delete(schema.agentAllocations).where(inArray(schema.agentAllocations.workspaceId, ids));
      await db.delete(domains).where(inArray(domains.workspaceId, ids));
      await db
        .delete(workspaces)
        .where(ownWorkspace);
    } finally {
      await sql.end();
    }
  });

  test("plaintext Vault download requires a recent admin session and includes every page", async () => {
    const path = "/v1/vault/export";
    const csv = { format: "csv", confirmPlaintext: true };
    const run = (body: object, token = "alex") => request(path, token, "POST", body, {});
    expect((await run(csv, "mcp-alex,vault:save")).status).toBe(401);
    expect((await request(path, "member", "POST", csv)).status).toBe(403);
    const stale = await run(csv, "no-org");
    expect(stale.status).toBe(403);
    expect((await stale.json()).clerk_error.reason).toBe("reverification-error");
    expect((await run({ format: "csv" })).status).toBe(400);
    expect((await run({ ...csv, format: "html" })).status).toBe(400);
    expect((await run({ ...csv, workspaceId: owner })).status).toBe(400);
    expect((await run(csv)).status).toBe(204);
    const [workspace] = await db.select().from(workspaces)
      .where(eq(workspaces.clerkUserId, "alex-" + suffix));
    const identityId = crypto.randomUUID();
    const email = "agent+" + identityId + "@inbox.eachid.dev";
    await db.insert(identities).values({ id: identityId, workspaceId: workspace.id, email, agent: "QA", name: "QA" });
    const save = (service: string, username?: string) =>
      request("/v1/vault", "alex", "POST", {
        identityId, service, username, password: '+ö,"test"\r\n秘密 ',
      }, {});
    expect((await save("https://www.example.org/account")).status).toBe(201);
    expect((await save("Example App", "name,with,commas")).status).toBe(201);
    const entries = await Promise.all(Array.from({ length: 103 }, async (_, i) => {
      const id = crypto.randomUUID();
      return { id, workspaceId: workspace.id, label: "Legacy " + i,
        ...await encryptValue(vaultKey, workspace.id, id, "fixture-" + i, "vault") };
    }));
    await db.insert(vaultEntries).values(entries);
    const file = await run(csv);
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Type")).toContain("text/csv");
    expect(file.headers.get("Content-Disposition")).toContain('attachment; filename="eachid-vault.csv"');
    expect(file.headers.get("Cache-Control")).toContain("no-store");
    expect(file.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const contents = await file.text();
    expect(contents).toStartWith("website,username,password\r\n");
    expect(contents).toContain(`"https://example.org","${email}","+ö,""test""\r\n秘密 "\r\n`);
    expect(contents).toContain('"Example App","name,with,commas",');
    for (let i=0;i<103;i++)
      expect(contents).toContain(`"Legacy ${i}","","fixture-${i}"\r\n`);
    expect((await run(csv, "other")).status).toBe(204);
    const txt = await run({ ...csv, format: "txt" });
    expect(txt.headers.get("Content-Type")).toContain("text/plain");
    expect(txt.headers.get("Content-Disposition")).toContain('eachid-vault.txt');
    const body = await txt.text();
    expect(body).toContain(`Website: https://example.org\r\nUsername: ${email}\r\nPassword: +ö,"test"\r\n秘密 `);
    expect(body.match(/Website: /g)).toHaveLength(105);
    await db.update(vaultEntries).set({ ciphertext: "bad" }).where(eq(vaultEntries.id, entries[101].id));
    const failed = await run(csv);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("fixture-");
    await db.delete(vaultEntries).where(eq(vaultEntries.workspaceId, workspace.id));
    await db.delete(identities).where(eq(identities.id, identityId));
  });

  test("GitHub reserves a stable prefix, with isolated inboxes and exact delivery", async () => {
    const prefix = (user: string) => request("/v1/inbox-prefix", user, "GET", undefined, {});
    const create = (user: string, email: string, key = crypto.randomUUID()) =>
      request("/v1/agents", user, "POST", { name: "Gaming", email }, { "Idempotency-Key": key });
    expect(await (await prefix("lime")).json()).toEqual({ prefix: null });
    github.set("lime-" + suffix, "Lime1");
    for (const result of await Promise.all([prefix("lime"), prefix("lime")]))
      expect(await result.json()).toEqual({ prefix: "lime1" });
    const directory = await (await request("/v1/identities", "lime", "GET", undefined, {})).json();
    expect(directory).toMatchObject([{ email: "lime1.forward@eachid.email", isForwarding: true }]);
    const protectedPath = "/v1/identities/" + directory[0].id;
    for (const body of [{ icon: "bot" }, { name: "edited", color: "blue" }, { agent: "other" }])
      expect((await request(protectedPath, "lime", "PATCH", body, {})).status).toBe(409);
    expect((await request(protectedPath, "lime", "DELETE", undefined, {})).status).toBe(405);
    expect((await request(protectedPath, "lime", "PATCH", { color: "blue" }, {})).status).toBe(200);
    expect((await create("lime", directory[0].email)).status).toBe(409);
    expect((await request("/v1/vault", "lime", "POST", {
      identityId: directory[0].id, service: "example.test", password: "demo",
    }, {})).status).toBe(422);
    for (const method of ["PATCH", "DELETE"]) {
      const response = await request("/v1/inbox-prefix", "lime", method, { prefix: "changed" }, {});
      expect(response.status).toBe(404);
    }
    for (const name of ["first.example.test", "second.example.test"]) {
      expect((await request("/v1/domains", "lime", "POST", { name }, {})).status).toBe(201);
    }
    expect(await (await request("/v1/domains", "lime", "GET", undefined, {})).json()).toHaveLength(2);
    github.set("lime-" + suffix, "Renamed");
    github.set("alex-" + suffix, "lime1");
    expect((await prefix("alex")).status).toBe(409);
    expect(await (await prefix("lime")).json()).toEqual({ prefix: "lime1" });
    github.set("alex-" + suffix, "Alex");
    const email = "lime1.gaming@eachid.email";
    expect((await create("alex", email)).status).toBe(422);
    expect((await create("lime", "lime10.gaming@eachid.email")).status).toBe(422);
    expect((await create("lime", "lime1." + "a".repeat(59) + "@eachid.email")).status).toBe(422);
    expect((await request("/v1/domains", "lime", "POST", { name: "EachID.Email." }, {})).status).toBe(422);
    expect((await request("/v1/identities", "alex", "POST", { email, name:"Test", agent:"Test" }, {})).status).toBe(422);
    const key = crypto.randomUUID();
    expect((await create("lime", email.toUpperCase(), key)).status).toBe(201);
    expect((await create("lime", email, key)).status).toBe(200);
    expect((await create("lime", email)).status).toBe(409);
    expect((await create("alex", "alex.gaming@eachid.email")).status).toBe(201);
    const deliver = (recipient: string) => request("/internal/email", ingestSecret, "POST", {
      recipient, sender: "test@example.com", deliveryId: "a".repeat(64), subject: "Hello",
      text: "Test", receivedAt: new Date().toISOString(), truncated: false,
    });
    expect((await deliver("lime1.unknown@eachid.email")).status).toBe(404);
    expect((await deliver(email)).status).toBe(201);
    const mail = async (user: string) => (await request("/v1/messages", user, "GET", undefined, {})).json();
    expect(await mail("lime")).toMatchObject([{ recipient: email }]);
    expect(await mail("alex")).toEqual([]);
  });

  test("owner-defined forwarding mappings, exact recipient hints and filtered pagination", async () => {
    github.set("lime-" + suffix, "lime1");
    github.set("alex-" + suffix, "alex");
    const settings = "/v1/forwarding";
    const sources = settings + "/sources";
    const personal = (path: string, method = "GET", body?: unknown, user = "lime") =>
      request(path, user, method, body, {});
    const recipient = "lime1.forward@eachid.email";
    expect((await request(settings, "lime")).status).toBe(403);
    expect(await (await personal(settings)).json()).toEqual({ destination: recipient, outlookEnabled: true, sources: [] });
    const email = "alice@example.test";
    const services = ["https://www.Store.Example.test/path"];
    const other = { email: "bob@example.test", services: [] };
    expect((await personal(sources, "POST", { email, services, provider: "outlook" })).status).toBe(400);
    expect(await (await personal(sources, "POST", { email, services })).json())
      .toEqual({ email, provider: "manual", services: ["store.example.test"] });
    expect((await personal(sources, "POST", { ...other, services })).status).toBe(200);
    expect((await personal(sources, "POST", other)).status).toBe(200);
    expect((await (await personal(settings, "GET", undefined, "alex")).json()).sources).toEqual([]);
    const setup = async (service: string) => {
      const res = await app.request("/mcp", {
        method: "POST", headers: { Authorization: "Bearer mcp-lime,inboxes:read",
          "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{
          name: "get_forwarding_setup", arguments: { service },
        }}),
      });
      return JSON.parse((await res.json()).result.content[0].text);
    };
    expect(await setup("store.example.test")).toMatchObject({ destination: recipient, loginEmail: email });
    expect((await setup("unknown.example.test")).loginEmail).toBeNull();
    const ingest = async (id: string, subject: string, text: string, originalRecipient?: string) =>
      request("/internal/email", ingestSecret, "POST", {
        recipient, sender: "test@example.com", deliveryId: id.repeat(64), subject, text, originalRecipient,
        receivedAt: new Date().toISOString(), truncated: false,
      });
    expect((await ingest("c","Hello","Your link",email)).status).toBe(201);
    expect((await ingest("d","Hello","uNSUBscribe here",other.email)).status).toBe(201);
    expect((await ingest("e","My NEWSLETTER","hello")).status).toBe(201);
    const [forward] = (await (await personal("/v1/identities?q=forward&page=1")).json()).items;
    const path = "/v1/messages?inbox=" + forward.id;
    const mail = async (q: string) => (await personal(path + q)).json();
    expect(await mail("&page=1&hideSpam=true&size=1")).toMatchObject({ total: 1, items: [{ originalRecipient: email }] });
    expect(await mail("&page=1")).toMatchObject({total:3});
    const [promo] = await mail("&originalRecipient=" + other.email);
    expect(promo.isSpam).toBe(true);
    await db.update(messages).set({isSpam:null}).where(eq(messages.id,promo.id));
    await classifyLegacyMail(db, vaultKey);
    expect(await mail("&page=1&unread=true&hideSpam=true")).toMatchObject({ total: 1 });
    expect(await mail("&page=1&unread=true")).toMatchObject({ total: 3 });
    expect((await setup("store.example.test")).loginEmail).toBe(email);
    expect((await personal(sources, "DELETE", {email})).status).toBe(204);
    expect((await setup("store.example.test")).loginEmail).toBeNull();
  });

  test("Forward separates credentials, approvals, test delivery and ambiguous challenges", async () => {
    github.set("alex-" + suffix, "alex");
    const personal = (path: string, body?: object) =>
      request("/v1/" + path, "alex", body ? "POST" : "GET", body, {});
    const call = (name: string, args: object, scopes = "vault:save,inboxes:read,mail:read") =>
      app.request("/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer mcp-alex," + scopes,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    const tool = async (name: string, args: object, fail = false) => {
      const result = (await (await call(name, args)).json()).result;
      expect(!!result.isError).toBe(fail);
      const text = result.content[0].text;
      expect(text).not.toMatch(/private-handle|private-secret/);
      return fail ? text : JSON.parse(text);
    };
    const service = "store.example.test",
      email = "source@example.test";
    const destination = (await (await personal("forwarding")).json()).destination;
    expect((await personal("forwarding/sources", { email, services: [service] })).ok).toBe(true);
    const resolver = "resolve_account_context";
    for (const scope of ["vault:save", "inboxes:read"])
      expect((await call(resolver, { service }, scope)).status).toBe(403);
    const context = await tool(resolver, { service, action: "signup", count: 2 });
    expect(context).toMatchObject({
      loginEmail: email,
      deliveryEmail: destination,
      deliveryTestedAt: null,
      requestedAccounts: 2,
    });
    const identityId = context.identityId;
    const test = await (await personal("forwarding/test", { email, check: false })).json();
    const check = async () =>
      (await (await personal("forwarding/test", { email, check: true })).json()).received;
    expect(await check()).toBe(false);
    const deliver = async (subject: string, letter: string, originalRecipient = email) => {
      const result = await request("/internal/email", ingestSecret, "POST", {
        recipient: destination,
        sender: "from@example.test",
        originalRecipient,
        deliveryId: letter.repeat(64),
        subject,
        text: "example",
        receivedAt: new Date().toISOString(),
        truncated: false,
      });
      expect(result.status).toBe(201);
    };
    await deliver(test.subject, "a");
    expect(await check()).toBe(true);
    expect((await tool(resolver, { service })).deliveryTestedAt).toBeTruthy();
    await deliver("Another message", "b");
    expect(
      (
        await tool("wait_for_email", {
          inbox: identityId,
          sender: "example.test",
          originalRecipient: email,
          since: new Date(Date.now() - 30000).toISOString(),
        })
      ).ambiguous,
    ).toBe(true);

    const base = { service, identityId };
    const login = (number: number) => ({
      ...base,
      loginEmail: email,
      accountLabel: "Account " + number,
      username: "private-handle-" + number,
      password: "private-secret-" + number,
    });
    const [first, second] = await Promise.all([1, 2].map((n) => tool("save_account", login(n))));
    expect(first.accountId).toBeTruthy();
    expect(second.accountId).not.toBe(first.accountId);
    expect((await personal("vault", { ...login(1), accountLabel: "Third" })).status).toBe(409);
    expect((await tool(resolver, { service })).needsSelection).toBe(true);
    expect((await tool("get_forwarding_setup", { service })).loginEmail).toBeNull();
    expect((await tool(resolver, { service, accountId: second.accountId })).loginEmail).toBe(email);
    expect(await tool("get_account_status", base, true)).toContain("accountId");
    expect((await tool("get_account_status", { ...base, accountId: first.accountId })).hasPassword).toBe(
      true,
    );
    const change = { ...base, reason: "change", idempotencyKey: crypto.randomUUID() };
    expect(await tool("request_password_change", change, true)).toContain("accountId");
    const approval = await tool("request_password_change", { ...change, accountId: second.accountId });
    expect(approval.accountLabel).toBe("Account 2");
    expect((await personal("password-changes/" + approval.id + "/review", { approve: true })).ok).toBe(
      true,
    );
    await tool("update_password", { id: approval.id, password: "private-secret-new" });
    const reveal = await (
      await personal("vault/reveal", {
        accountIds: [first.accountId, second.accountId],
        confirmPlaintext: true,
      })
    ).json();
    expect(reveal.items.map((r: { password: string }) => r.password)).toEqual([
      "private-secret-1",
      "private-secret-new",
    ]);
    expect((await (await personal("inventory?service=" + service)).json()).total).toBe(2);
    const third = await tool("record_account", {
      ...base,
      method: "password",
      status: "pending",
      loginEmail: email,
      accountLabel: "Account 3",
    });
    expect((await tool("save_account", { ...login(3), accountId: third.accountId })).accountId).toBe(
      third.accountId,
    );
    const secondEmail = "work@example.test";
    expect(
      (await personal("forwarding/sources", { email: secondEmail, services: [service] })).status,
    ).toBe(200);
    await deliver("Shared sender", "c", secondEmail);
    const onlySecond = await tool("wait_for_email", {
      inbox: identityId,
      sender: "example.test",
      originalRecipient: secondEmail,
      since: new Date(Date.now() - 30000).toISOString(),
    });
    expect(onlySecond.message.id).toBeTruthy();
    const options = await tool(resolver, { service, action: "signup" });
    expect(options.needsConfirmation).toBe(true);
    expect(options.availableEmails.sort()).toEqual([email, secondEmail].sort());
    expect((await tool("get_forwarding_setup", { service })).loginEmail).toBeNull();
    const fourth = await tool("save_account", {
      ...login(4),
      loginEmail: secondEmail,
      username: login(1).username,
    });
    expect(
      (await personal("vault", { ...login(4), loginEmail: secondEmail, username: login(1).username }))
        .status,
    ).toBe(409);
    expect(await tool(resolver, { service, loginEmail: secondEmail })).toMatchObject({
      identityId,
      deliveryEmail: destination,
      loginEmail: secondEmail,
      deliveryTestedAt: null,
      accountId: fourth.accountId,
      total: 1,
      needsSelection: false,
      needsConfirmation: false,
    });
    expect(await tool(resolver, { service, loginEmail: email })).toMatchObject({
      total: 3,
      needsSelection: true,
      loginEmail: email,
      accountId: null,
    });
    expect(await tool(resolver, { service, accountId: fourth.accountId, loginEmail: email }, true)).toBe(
      "Account not found",
    );
    expect((await tool(resolver, { service, accountId: first.accountId })).loginEmail).toBe(email);
    expect(
      (await request("/v1/forwarding/sources", "alex", "DELETE", { email: secondEmail }, {})).status,
    ).toBe(204);
    const remaining = await tool(resolver, { service, accountId: first.accountId });
    expect(remaining.sourceConfigured).toBe(true);
    expect(remaining.deliveryTestedAt).toBeTruthy();
    expect((await tool(resolver, { service, accountId: fourth.accountId })).sourceConfigured).toBe(false);
    expect(
      (await (await personal("identities?page=1&forService=" + service)).json()).items.filter(
        (i: { id: string }) => i.id === identityId,
      ),
    ).toHaveLength(1);
  });

  test("Outlook state is scoped, private, expiring and single use", async () => {
    github.set("lime-" + suffix, "lime1");
    github.set("alex-" + suffix, "alex");
    const start = (body: object) => request("/v1/forwarding/outlook/start", "lime", "POST", body, {});
    const finish = (user: string, state: string) =>
      request("/v1/forwarding/outlook/finish", user, "POST", {state,code:"fixture"}, {});
    expect((await start({destination:"attacker@example.test"})).status).toBe(400);
    expect((await start({disconnect:"unknown@example.test"})).status).toBe(404);
    const state = new URL((await (await start({})).json()).url).searchParams.get("state")!;
    expect((await finish("alex",state)).status).toBe(400);
    const [row] = await db.select().from(schema.outlookStates).where(eq(schema.outlookStates.digest, outlookDigest(state)));
    expect(row.digest).not.toEqual(state);
    await db.update(schema.outlookStates).set({expiresAt:new Date(0)}).where(eq(schema.outlookStates.digest,row.digest));
    expect((await finish("lime",state)).status).toBe(400);
    const next = new URL((await (await start({})).json()).url).searchParams.get("state")!;
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => Response.json({}, { status:400 })) as unknown as typeof fetch;
      expect((await finish("lime",next)).status).toBe(502);
      expect((await finish("lime",next)).status).toBe(400);
      const email = "primary@outlook.com";
      const settings = async () => (await request("/v1/forwarding", "lime", "GET", undefined, {})).json();
      let rule: { id: string; actions: { redirectTo: { emailAddress: { address: string } }[] } } | undefined;
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        if (url.endsWith("/token")) return Response.json({access_token:"test"});
        if (url.endsWith("?$select=mail")) return Response.json({mail: email});
        if (init.method === "GET") return Response.json({value:rule ? [rule] : []});
        if (init.method === "DELETE") {
          rule = undefined;
          return new Response(null, {status:204});
        }
        rule = { ...JSON.parse(String(init.body)), id:"test-rule" };
        return Response.json(rule, {status:201});
      }) as unknown as typeof fetch;
      const connect = async (input: object) => {
        const params = new URL((await (await start(input)).json()).url).searchParams;
        return (await finish("lime",params.get("state")!)).json();
      };
      expect(await connect({})).toEqual({email,connected:true});
      expect(rule?.actions.redirectTo[0].emailAddress.address).toBe("lime1.forward@eachid.email");
      expect((await settings()).sources).toContainEqual({email, provider:"outlook", services:[]});
      expect((await request("/v1/forwarding/sources", "lime", "DELETE", {email}, {})).status).toBe(409);
      expect(await connect({disconnect:email})).toEqual({email,connected:false});
      expect(rule).toBeUndefined();
      expect((await settings()).sources.some((s: {email: string}) => s.email === email)).toBe(false);
    } finally { globalThis.fetch = originalFetch; }
  });

  test("concurrent API replicas recover one persistent encrypted site signing key", async () => {
    const id = suffix + ".example.org";
    const freshKek = () => importVaultKey(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"));
    const kek = await freshKek();
    async function directory() {
      const key = await loadBotKey(db, kek, id);
      return createBotIdentity(key).directoryResponse().text();
    }
    try {
      const [a, b] = await Promise.all([directory(), directory()]);
      expect(a).toBe(b);
      expect(await directory()).toBe(a);
      const rows = await db.select().from(schema.botSigningKeys).where(eq(schema.botSigningKeys.id,id));
      expect(rows).toHaveLength(1);
      await expect(loadBotKey(db, await freshKek(), id)).rejects.toThrow();
      expect(await directory()).toBe(a);
    } finally {
      await db.delete(schema.botSigningKeys).where(eq(schema.botSigningKeys.id,id));
    }
  });

  test("agents can register without a user, access only their profile and revoke all issued tokens", async () => {
    const created = await app.request("/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "CI agent" }),
    });
    expect(created.status).toBe(201);
    const client = await created.json();
    const issue = (scope: string, secret = client.client_secret) =>
      app.request("/oauth/token", {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(client.client_id + ":" + secret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: "client_credentials", scope }),
      });
    try {
      expect((await issue("workspace")).status).toBe(400);
      expect((await issue("agent:profile", "invalid")).status).toBe(401);
      const issued = await issue("agent:profile");
      expect(issued.status).toBe(200);
      const { access_token } = await issued.json();
      expect(
        (await (await request("/v1/agent-profile", access_token)).json())
          .client_id,
      ).toBe(client.client_id);
      expect((await request("/v1/identities", access_token)).status).toBe(401);
      expect((await request("/v1/messages", access_token, "GET", undefined, {})).status).toBe(401);
      expect((await request("/v1/agents", access_token, "POST", { name: "Agent" }, {})).status).toBe(401);
      expect(
        (await request("/v1/agent-profile", access_token, "DELETE")).status,
      ).toBe(204);
      expect((await request("/v1/agent-profile", access_token)).status).toBe(
        401,
      );
      expect((await issue("agent:profile")).status).toBe(401);
    } finally {
      await db
        .delete(schema.agentClients)
        .where(eq(schema.agentClients.id, client.client_id));
    }
  });

  test("one Cloudflare approval can finish incomplete mail setup, but old and conflicting requests cannot start", async () => {
    const name = "mail-" + suffix + ".example.test";
    const claim = await (await request("/v1/domains", "owner", "POST", { name }, {})).json();
    const [row] = await db.update(domains).set({ verifiedAt: new Date() })
      .where(eq(domains.id, claim.id)).returning();
    let conflict = false;
    const dns = async (url: URL) => {
      const type = url.searchParams.get("type");
      if (type === "SOA") return Response.json({Status: 0, Authority: [{type: 6, name, data: "ns.example.test."}]});
      if (type === "NS") return Response.json({Status: 0, Answer: [{type: 2, name, data: "joe.ns.cloudflare.com."}]});
      if (type === "MX" && conflict)
        return Response.json({Status: 0, Answer: [{type: 15, name, data: "5 mail.example.test."}]});
      return Response.json({Status: 0, Answer: [{type: 16, name: claim.verification.name, data: claim.verification.value}]});
    };
    const router = new Hono<AppEnv>();
    router.use("*", async (c, next) => {
      c.set("workspaceId", row.workspaceId);
      c.set("isPersonal", true);
      c.set("isAdmin", true);
      await next();
    });
    router.route("/", domainRoutes(db, dns, undefined, vaultKey));
    const setup = async () => (await router.request("/" + claim.id + "/setup")).json();
    const start = (body?: string) => router.request("/" + claim.id + "/cloudflare/start", { method: "POST", body });
    const intent = JSON.stringify({ setup: "ownership-and-mail" });
    expect(await setup()).toMatchObject({ cloudflare: true, record: { present: true }, routing: { status: "pending" } });
    expect((await start()).status).toBe(409);
    expect((await start(intent)).status).toBe(200);
    conflict = true;
    expect(await setup()).toMatchObject({ cloudflare: false, routing: { status: "conflict" } });
    expect((await start(intent)).status).toBe(409);
  });

  test("a workspace admin can remove an unused domain, including a pending claim", async () => {
    const name = "remove." + hostname;
    const add = async () => (await request("/v1/domains", "owner", "POST", { name })).json();
    const first = await add();
    const url = "/v1/domains/" + first.id;
    expect((await request(url, "member", "DELETE")).status).toBe(403);
    expect((await request(url, "other", "DELETE")).status).toBe(404);
    expect((await request(url, "owner", "DELETE", undefined, {})).status).toBe(404);
    expect((await request("/v1/domains/oops", "owner", "DELETE")).status).toBe(400);
    expect((await request(url, "owner", "DELETE")).status).toBe(204);
    expect((await request(url, "owner", "DELETE")).status).toBe(404);
    const second = await add();
    expect(second.id).not.toBe(first.id);
    expect(second.verification.value).not.toBe(first.verification.value);
    await db.update(domains).set({verifiedAt:new Date()}).where(eq(domains.id,second.id));
    const path = "/v1/domains/" + second.id;
    expect((await request(path, "owner", "DELETE")).status).toBe(409);
    expect((await request(path, "owner", "DELETE", { confirmDomain: "wrong.test" })).status).toBe(409);
    expect((await request(path, "owner", "DELETE", { confirmDomain: name })).status).toBe(204);
  });

  test("scheduled DNS checks are leased, preserve state on outages and stop when disconnected", async () => {
    const name = "monitor." + hostname;
    const add = async () => (await request("/v1/domains", "other", "POST", { name }, {})).json();
    const first = await add();
    const path = "/v1/domains/" + first.id;
    const match = eq(domains.id, first.id);
    const current = async () => (await db.select().from(domains).where(match))[0];
    const due = async () => db.update(domains).set({ nextCheckAt: new Date(0) }).where(match);
    const before = await current();
    expect(before.nextCheckAt.getTime() - before.createdAt.getTime()).toBe(60_000);
    const answers = [
      { name: first.verification.name, type: 16, data: first.verification.value },
      { name, type: 16, data: routeValue(before) },
      ...[1, 2].map(i => ({ name, type: 15, data: "0 mx" + i + ".forwardemail.net." })),
    ];
    let calls = 0;
    const resolve = async (url: URL) => {
      if (![name, first.verification.name].includes(url.searchParams.get("name")!)) throw new Error();
      calls++;
      return Response.json({ Status: 0, Answer: answers });
    };
    await due();
    await Promise.all([checkDueDomains(db, resolve), checkDueDomains(db, resolve)]);
    expect(calls).toBe(3);
    const active = await current();
    expect(active.verifiedAt).toBeTruthy();
    expect(active.routingVerifiedAt).toBeTruthy();
    expect(active.firstVerifiedAt).toEqual(active.verifiedAt);
    const [mailbox] = await db.insert(identities).values({
      workspaceId: active.workspaceId, domainId: active.id,
      email: "test@" + name, name: "Monitor", agent: "Monitor",
    }).returning();
    await due();
    await checkDueDomains(db, async () => Response.json({ Status: 2 }));
    expect((await current()).routingVerifiedAt).toEqual(active.routingVerifiedAt);
    await due();
    await checkDueDomains(db, async () => Response.json({ Status: 3 }));
    expect(await current()).toMatchObject({
      verifiedAt: null, routingVerifiedAt: null, firstVerifiedAt: active.verifiedAt, checkFailures: 1,
    });
    const stale = await request(path, "stale-other", "DELETE", { confirmDomain: name }, {});
    expect(stale.status).toBe(403);
    expect((await stale.json()).clerk_error.reason).toBe("reverification-error");
    // DNS responses arriving after removal must not restore delivery.
    await due();
    let disconnected = false;
    await checkDueDomains(db, async url => {
      if (url.searchParams.get("name") === first.verification.name) {
        const removed = await request(path, "other", "DELETE", { confirmDomain: name }, {});
        disconnected = removed.status === 204;
      }
      return resolve(url);
    });
    expect(disconnected).toBe(true);
    expect((await current()).disconnectedAt).toBeTruthy();
    expect((await request(path + "/verify", "other", "POST", undefined, {})).status).toBe(404);
    expect((await (await request("/v1/domains", "other", "GET", undefined, {})).json())
      .some((d: { id: string }) => d.id === first.id)).toBe(false);
    await due();
    calls = 0;
    await checkDueDomains(db, resolve);
    expect(calls).toBe(0);
    const reconnect = await add();
    expect(reconnect.id).toBe(first.id);
    expect(reconnect.verification.value).not.toBe(first.verification.value);
    const restored = await current();
    expect(restored.routeKey).not.toBe(before.routeKey);
    expect(restored.verifiedAt).toBeNull();
    expect(restored.routingVerifiedAt).toBeNull();
    expect((await db.select().from(identities).where(eq(identities.id, mailbox.id)))[0]).toEqual(mailbox);
  });

  test("verified-domain inboxes stay isolated across users and active organizations", async () => {
    const key = crypto.randomUUID();
    const create = (token: string, name: string, requestKey: string = key) =>
      request("/v1/agents", token, "POST", { name, email: "project@" + hostname }, { "Idempotency-Key": requestKey });
    const personal = (path: string, token: string, method = "GET", body?: unknown) =>
      request(path, token, method, body, {});
    const orgCreate = await request("/v1/agents", "owner", "POST", { name: "Team" });
    expect(orgCreate.status).toBe(403);
    expect((await create("owner", "Test", "invalid")).status).toBe(400);
    expect((await personal("/v1/agents", "owner", "POST", {name:"Project"})).status).toBe(400);
    expect((await personal("/v1/agents", "owner", "POST", {name:"Project",email:"a@inbox.eachid.dev"})).status).toBe(422);
    const claim = await (await personal("/v1/domains", "owner", "POST", {name: hostname})).json();
    expect((await create("owner", "Project")).status).toBe(422);
    await db.update(domains).set({verifiedAt: new Date()}).where(eq(domains.id, claim.id));
    expect((await create("owner", "Project")).status).toBe(422);
    await db.update(domains).set({routingVerifiedAt: new Date()}).where(eq(domains.id, claim.id));
    const responses = await Promise.all([create("owner", "Project"), create("no-org", "Project")]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    const [agent, duplicate] = await Promise.all(responses.map((r) => r.json()));
    const addresses = await (await personal("/v1/domains", "owner")).json();
    expect(addresses).toContainEqual(expect.objectContaining({ id: claim.id, mailboxCount: 1 }));
    expect((await personal("/v1/domains/" + claim.id, "owner", "DELETE")).status).toBe(409);
    expect(duplicate).toEqual(agent);
    const identity = agent;
    expect(identity).toEqual({ id: agent.id, name: "Project", agent: "Project", color: "lime", icon: "bot", isForwarding: false,
      domain: hostname, email: "project@" + hostname });
    expect((await create("owner", "Different")).status).toBe(409);
    expect((await request("/v1/agents", "owner", "POST", {name: "Project", email: agent.email, color: "pink"}, { "Idempotency-Key": key })).status).toBe(409);
    expect(await (await personal("/v1/identities", "member")).json()).toEqual([]);
    const memberAgent = await create("member", "Project");
    expect(memberAgent.status).toBe(422);
    expect((await request("/v1/agents", "owner", "POST", {name:"Project", email:"new@" + hostname}, {"Idempotency-Key":key})).status).toBe(409);
    expect((await create("owner","Project",crypto.randomUUID())).status).toBe(409);
    expect(await (await personal("/v1/identities", "no-org")).json()).toEqual([identity]);
    expect((await (await request("/v1/identities", "owner")).json()).some((row: { id: string }) => row.id === agent.id)).toBe(false);
    expect((await personal("/v1/domains", "member", "POST", { name: "INBOX.EachID.dev." })).status).toBe(422);
    expect((await personal("/v1/identities", "member", "POST", { name: "Mine", agent: "Mine", email: agent.email })).status).toBe(422);
    expect((await personal("/v1/identities/" + agent.id, "member", "DELETE")).status).toBe(405);
    const mail = { recipient: agent.email, sender: "team@example.test", deliveryId: "e".repeat(64),
      subject: "Notes", text: "Personal inbox note", receivedAt: new Date().toISOString(), truncated: false };
    expect((await request("/internal/email", ingestSecret, "POST", mail)).status).toBe(201);
    expect((await request("/internal/email", ingestSecret, "POST", mail)).status).toBe(200);
    const messagesPath = "/v1/messages?inbox=" + agent.id;
    const [received] = await (await personal(messagesPath, "owner")).json();
    expect(received.recipient).toBe(agent.email);
    expect((await personal("/v1/agents", "owner", "POST", {name: "Invalid", color: "neon"})).status).toBe(400);
    const second = await (await personal("/v1/agents", "owner", "POST", {name: "Studio", email:"studio@" + hostname, color: "blue"})).json();
    expect(second.color).toBe("blue");
    expect((await request("/internal/email", ingestSecret, "POST", {
      ...mail, recipient: second.email, deliveryId: "d".repeat(64),
    })).status).toBe(201);
    const filter = async (query: string) => (await personal("/v1/messages?" + query, "owner")).json();
    const both = await filter("");
    expect(both).toHaveLength(2);
    expect(await filter("before=" + both[0].id)).toEqual([both[1]]);
    expect(await filter("before=" + both[1].id)).toEqual([]);
    expect(await filter("q=PROject")).toEqual([received]);
    expect(await filter("q=" + encodeURIComponent(agent.email))).toEqual([received]);
    expect(await filter("q=%25")).toEqual([]);
    expect(await filter("q=studio")).toMatchObject([{ recipient: second.email }]);
    expect(await filter("q=studio&inbox=" + agent.id)).toEqual([]);
    expect(await filter("color=blue")).toEqual(both);
    const updated = await personal("/v1/identities/" + second.id, "owner", "PATCH", { color: "lime" });
    expect((await updated.json()).color).toBe("lime");
    expect(await filter("")).toEqual(both);
    expect((await personal("/v1/identities/" + second.id, "owner", "DELETE")).status).toBe(405);
    const detail = "/v1/messages/" + received.id;
    expect((await (await personal(detail, "no-org")).json()).text).toBe(mail.text);
    expect((await personal(detail, "member")).status).toBe(404);
    expect((await request(detail, "owner")).status).toBe(404);
    expect(await (await personal(messagesPath, "member")).json()).toEqual([]);
    expect((await personal("/v1/identities/" + agent.id, "owner", "PATCH", { name: "Renamed" })).status).toBe(200);
    expect(await (await create("owner", "Project")).json()).toMatchObject({id:agent.id,name:"Renamed",email:agent.email});
    expect((await personal("/v1/identities/" + agent.id, "owner", "DELETE")).status).toBe(405);
    expect((await create("owner", "Project")).status).toBe(200);
    expect((await request("/internal/email", ingestSecret, "POST", mail)).status).toBe(200);
    expect((await personal("/v1/agents", "owner", "POST", { name: "Project", email: "other@" + hostname })).status).toBe(201);
    // Existing issued addresses remain deliverable after removing new allocations.
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.clerkUserId, "owner-" + suffix));
    const id = crypto.randomUUID();
    const legacy = "agent+" + id + "@inbox.eachid.dev";
    await db.insert(identities).values({id, workspaceId:workspace.id, email:legacy, name:"Older", agent:"Older"});
    expect((await request("/internal/email", ingestSecret, "POST", {...mail,recipient:legacy,deliveryId:"8".repeat(64)})).status).toBe(201);
    await db.update(domains).set({verifiedAt:null}).where(eq(domains.id,claim.id));
    expect((await personal("/v1/domains/" + claim.id, "owner", "DELETE")).status).toBe(409);
  });

  test("the hosted MCP enforces per-tool consent, isolation, pagination and safe retries",async()=>{
    const tool = async (token:string,name:string,args:object={})=>app.request("/mcp",{
      method:"POST",
      headers:{"Content-Type":"application/json",Accept:"application/json, text/event-stream",
        Authorization:"Bearer "+token,"X-EachID-Workspace":"organization"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}}),
    });
    const noVault="mcp-owner,inboxes:read,inboxes:write,mail:read,domains:write";
    const full=noVault+",vault:save";
    const run=async(name:string,args:object={},token=full)=>{
      const res=await tool(token,name,args);
      expect(res.status).toBe(200);
      return (await res.json()).result;
    };
    const data=async(name:string,args:object={},token=full)=>{
      const result=await run(name,args,token);
      expect(result.isError).not.toBe(true);
      return JSON.parse(result.content[0].text);
    };
    expect((await tool("owner","list_identities")).status).toBe(401);
    expect((await request("/v1/vault",full,"GET",undefined,{})).status).toBe(401);
    const readOnly="mcp-owner,inboxes:read";
    for(const name of ["create_agent","update_agent","list_messages","search_messages","read_message","get_otp","get_verification_link","prepare_domain","verify_domain"]){
      const denied=await tool(readOnly,name);
      expect(denied.status).toBe(403);
      expect(denied.headers.get("WWW-Authenticate")).toContain("insufficient_scope");
    }
    const name = "mcp-" + hostname;
    const args={name:"Studio",email:"studio@" + name,color:"blue",idempotencyKey:crypto.randomUUID()};
    expect((await (await tool(full, "create_agent", {name:"Studio",idempotencyKey:args.idempotencyKey})).json()).error.code).toBe(-32602);
    expect((await run("create_agent",args)).isError).toBe(true);
    const claim = await (await request("/v1/domains","owner","POST",{name},{})).json();
    await db.update(domains).set({verifiedAt:new Date(),routingVerifiedAt:new Date()}).where(eq(domains.id,claim.id));
    const agent=await data("create_agent",args);
    expect(await data("create_agent",args)).toEqual(agent);
    expect(agent.inboxUrl).toContain(agent.id);
    const changed=await data("update_agent",{id:agent.id,name:"Design",color:"pink",icon:"palette"});
    expect(changed.email).toBe(agent.email);
    expect(changed.color).toBe("pink");
    expect(changed.icon).toBe("palette");
    expect(await data("list_identities",{page:1,q:"Design"},readOnly)).toMatchObject({total:1,items:[changed]});
    expect(await data("list_identities",{},readOnly)).toContainEqual(changed);
    const consent = "mcp-owner,vault:save";
    const login = {service:"https://WWW.Example.com/signup?source=example",identityId:agent.id,password:"test-only password"};
    for(const method of ["check_account_mailboxes","save_account"]){
      expect((await tool(noVault,method,login)).status).toBe(403);
    }
    const saved = await data("save_account",login);
    expect(saved).toEqual({id:expect.any(String),identityId:agent.id,service:"example.com"});
    expect(await data("check_account_mailboxes",{service:"Example.com"},consent)).toEqual({linkedMailboxIds:[agent.id]});
    expect(await data("check_account_mailboxes",{service:"example.com"},"mcp-other,vault:save")).toEqual({linkedMailboxIds:[]});
    expect((await run("save_account",login,"mcp-other,vault:save")).isError).toBe(true);
    expect((await run("save_account",login,consent)).isError).toBe(true);
    const savedPath="/v1/vault/"+saved.id;
    for (const [toolName, path, id] of [
      ["delete_account", savedPath, saved.id],
      ["delete_agent", "/v1/identities/"+agent.id, agent.id],
      ["delete_domain", "/v1/domains/"+claim.id, claim.id],
    ]) {
      expect((await (await tool(full,toolName,{id})).json()).error.code).toBe(-32602);
      expect((await request(path,full,"DELETE",undefined,{})).status).toBe(401);
    }
    expect((await (await request(savedPath,"owner","GET",undefined,{})).json()).username).toBe(agent.email);
    expect((await request("/v1/identities/"+agent.id,"owner","DELETE",undefined,{})).status).toBe(405);
    expect((await request(savedPath,"owner","DELETE",undefined,{})).status).toBe(204);
    const verificationLink="https://signup.example.test/verify?token=testing";
    const message={recipient:agent.email,deliveryId:"b".repeat(64),sender:"notes@example.test",subject:"Verify your email",
      receivedAt:new Date().toISOString(),text:"private message\nOTP: 000192\n"+verificationLink,truncated:false};
    const dest={url:"https://events.example.test/mail/private-path",identityId:agent.id};
    expect((await request("/v1/webhooks","other","POST",dest,{})).status).toBe(404);
    const hook=await (await request("/v1/webhooks","owner","POST",dest,{})).json();
    expect(hook.secret).toBeString();
    const hooks=await (await request("/v1/webhooks","owner","GET",undefined,{})).text();
    expect(JSON.parse(hooks)).toContainEqual(expect.objectContaining({id:hook.id,last:null}));
    expect(hooks).not.toContain(hook.secret);
    expect(hooks).not.toContain("private-path");
    expect((await request("/internal/email",ingestSecret,"POST",message)).status).toBe(201);
    expect((await request("/internal/email",ingestSecret,"POST",message)).status).toBe(200);
    const payloads:string[]=[];
    let verified=false;
    const receive=async (url:URL,body:string,headers:Record<string,string>)=>{
      payloads.push(body);
      verified=url.href===dest.url && await verifyWebhook(hook.secret,body,new Headers(headers));
      return payloads.length===2;
    };
    expect(await deliverNext(db,vaultKey,receive)).toBe(true);
    expect(verified).toBe(true);
    expect(await deliverNext(db,vaultKey,receive)).toBe(false);
    await db.update(schema.deliveries).set({nextAt:new Date(0)}).where(eq(schema.deliveries.webhookId,hook.id));
    expect(await deliverNext(db,vaultKey,receive)).toBe(true);
    expect(verified).toBe(true);
    const delivered = await (await request("/v1/webhooks","owner","GET",undefined,{})).json();
    expect(delivered.find((h:{id:string})=>h.id===hook.id)?.last).toMatchObject({delivered:true,attempts:2});
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toBe(payloads[1]);
    expect(Object.keys(JSON.parse(payloads[0])).sort()).toEqual(["id","identityId","messageId","receivedAt","type"]);
    expect((await request("/v1/webhooks/"+hook.id,"other","DELETE",undefined,{})).status).toBe(404);
    expect((await request("/v1/webhooks/"+hook.id,"owner","DELETE",undefined,{})).status).toBe(204);
    const page=await data("list_messages",{inbox:agent.id});
    expect(page.messages).toHaveLength(1);
    const {id}=page.messages[0];
    expect(page.messages[0].text).toBeUndefined();
    expect(await data("search_messages",{query:"design",inbox:agent.id})).toEqual(page);
    expect((await data("list_messages",{inbox:agent.id,before:id})).messages).toEqual([]);
    const unreadPage=async()=> (await request("/v1/messages?page=1&unread=true&inbox="+agent.id,"owner","GET",undefined,{})).json();
    expect((await unreadPage()).total).toBe(1);
    expect((await data("read_message",{id})).text).toBe(message.text);
    expect((await unreadPage()).total).toBe(0);
    expect((await (await tool(full,"delete_message",{id})).json()).error.code).toBe(-32602);
    expect((await request("/v1/messages/"+id,full,"DELETE",undefined,{})).status).toBe(401);
    const other="mcp-other,mail:read,inboxes:write";
    for(const [name,expected] of [["get_otp",{otp:"000192"}],["get_verification_link",{verificationLink}]] as const){
      const deliveryId = (name === "get_otp" ? "c" : "d").repeat(64);
      expect((await request("/internal/email",ingestSecret,"POST",{...message,deliveryId})).status).toBe(201);
      const unread = await unreadPage();
      expect(unread.total).toBe(1);
      expect(await data(name,{id:unread.items[0].id},"mcp-owner,mail:read")).toEqual(expected);
      expect((await unreadPage()).total).toBe(0);
      const denied=await run(name,{id},other);
      expect(denied.isError).toBe(true);
      expect(denied.content[0].text).toBe("Message not found");
      for (const invalid of [{id:"../vault"},{id,inbox:agent.id},{}]) {
        expect((await (await tool(full,name,invalid)).json()).error.code).toBe(-32602);
      }
    }
    expect((await data("list_messages",{inbox:agent.id},other)).messages).toEqual([]);
    const history=await (await request("/v1/history?inbox="+agent.id,"owner","GET",undefined,{})).json();
    for(const action of ["create_agent","update_agent","read_message","get_otp","get_verification_link","save_account"]){
      expect(history.items).toContainEqual(expect.objectContaining({action,email:agent.email,clientId:"test-client",success:true}));
    }
    expect(JSON.stringify(history)).not.toMatch(/private message|000192|test-only password|test-secret|verify\?token/);
    expect((await (await request("/v1/history?q="+encodeURIComponent(agent.email),"other","GET",undefined,{})).json()).total).toBe(0);
    expect((await run("read_message",{id},other)).isError).toBe(true);
    expect((await run("update_agent",{id:agent.id,name:"Taken"},other)).isError).toBe(true);
    for(const [name,args] of [["read_message",{id:"../vault"}],["update_agent",{id:agent.id}],["list_messages",{workspaceId:"other"}],["get_vault",{}]] as const){
      expect((await (await tool(full,name,args)).json()).error.code).toBe(-32602);
    }
    expect((await request("/v1/identities/"+agent.id,"owner","DELETE",undefined,{})).status).toBe(405);
  });

  test("stores scoped ciphertext, accepts only verified mail, and deduplicates Worker retries", async () => {
    expect((await app.request("/health")).status).toBe(200);
    expect(
      (await app.request("/workspace?token=ignore")).headers.get("Location"),
    ).toBe("https://eachid.example/workspace");
    const newIdentity = { name: "Testing", email: address, agent: "Test", color: "orange" };
    const registered = await request("/v1/domains", "owner", "POST", {
      name: hostname,
    });
    expect(registered.status).toBe(201);
    const { id: domainId } = await registered.json();
    expect((await request(`/v1/domains/${domainId}/setup`, "other")).status).toBe(404);
    expect((await request(`/v1/domains/${domainId}/connect`, "other", "POST")).status).toBe(404);
    expect((await request(`/v1/domains/${domainId}/connect`, "member", "POST")).status).toBe(403);
    expect((await request(`/v1/domains/${domainId}/connect`, "owner", "POST")).status).toBe(503);
    expect(
      (await request("/v1/identities", "owner", "POST", newIdentity)).status,
    ).toBe(422);
    const [route] = await db
      .update(domains)
      .set({ verifiedAt: new Date(), routingVerifiedAt: new Date() })
      .where(eq(domains.id, domainId)).returning();
    expect(
      (await request("/v1/identities", "other", "POST", newIdentity)).status,
    ).toBe(422);
    const created = await request(
      "/v1/identities",
      "owner",
      "POST",
      newIdentity,
    );
    expect(created.status).toBe(201);
    const identity = await created.json();
    const alternate = await request("/v1/identities","owner","POST",{
      ...newIdentity, email:"second@" + hostname,
    });
    expect(alternate.status).toBe(201);
    const secondMailbox = await alternate.json();
    expect(identity.color).toBe("orange");
    expect(identity.forwardingAddress).toBeUndefined();
    expect(route.routeKey).toMatch(/^[a-f0-9]{16}$/);
    expect(await (await request("/v1/identities", "other")).json()).toEqual([]);
    expect(
      (await request("/v1/identities/" + identity.id, "other", "DELETE"))
        .status,
    ).toBe(405);
    const mail = {
      recipient: address,
      sender: "sender@example.test",
      deliveryId: "b".repeat(64),
      subject: "Project notes",
      text: "The private notes",
      truncated: false,
      receivedAt: new Date().toISOString(),
    };
    expect(
      (
        await request("/internal/email", ingestSecret, "POST", {
          ...mail,
          recipient: `other@${hostname}`,
        })
      ).status,
    ).toBe(404);
    const deliveries = await Promise.all([
      request("/internal/email", ingestSecret, "POST", mail),
      request("/internal/email", ingestSecret, "POST", mail),
    ]);
    expect(deliveries.map((r) => r.status).sort()).toEqual([200, 201]);
    const list = await (await request("/v1/messages", "member")).json();
    const inboxPath = "/v1/messages?inbox=" + identity.id;
    expect(await (await request(inboxPath, "member")).json()).toEqual(list);
    expect(await (await request(inboxPath, "other")).json()).toEqual([]);
    expect(
      await (
        await request("/v1/messages?inbox=" + crypto.randomUUID(), "member")
      ).json(),
    ).toEqual([]);
    expect((await request("/v1/messages?inbox=invalid", "member")).status).toBe(
      400,
    );
    expect(list).toHaveLength(1);
    expect(list[0].text).toBeUndefined();
    const messageId = list[0].id;
    expect(
      (await (await request("/v1/messages/" + messageId, "member")).json())
        .text,
    ).toBe(mail.text);
    expect((await request("/v1/messages/" + messageId, "other")).status).toBe(
      404,
    );
    const [stored] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId));
    expect(JSON.stringify(stored)).not.toContain(mail.text);
    const forwarded = { ...mail, sender: "SRS0=abc=XY=example.test=sender@forwarder.test",
      recipient: `agent+${route.routeKey}-inbox@inbox.eachid.dev`, deliveryId: "c".repeat(64) };
    for (const recipient of [`agent+${route.routeKey}-typo@inbox.eachid.dev`, "agent+0000000000000000-inbox@inbox.eachid.dev", `agent+${identity.id}@inbox.eachid.dev`]) {
      expect((await request("/internal/email", ingestSecret, "POST", { ...forwarded, recipient })).status).toBe(404);
    }
    expect((await request("/internal/email", ingestSecret, "POST", {
      ...forwarded, recipient: `agent+${route.routeKey}-second@inbox.eachid.dev`,
    })).status).toBe(201);
    const secondMessages = await (await request("/v1/messages?inbox=" + secondMailbox.id, "owner")).json();
    expect(secondMessages.map((m: {recipient:string}) => m.recipient)).toEqual([secondMailbox.email]);
    expect((await request("/internal/email", ingestSecret, "POST", { ...forwarded, sender: "sender\r\nBcc: other@example.test" })).status).toBe(400);
    expect((await request("/internal/email", ingestSecret, "POST", forwarded)).status).toBe(201);
    expect((await request("/internal/email", ingestSecret, "POST", forwarded)).status).toBe(200);
    const forwardedList = await (await request(inboxPath, "owner")).json();
    expect(forwardedList).toHaveLength(2);
    expect(forwardedList.every((m: { sender: string }) => m.sender === "sender@example.test")).toBe(true);
    expect(await (await request(inboxPath + "&q=sender%40example.test", "owner")).json()).toHaveLength(2);
    const rich = { ...forwarded, deliveryId: "d".repeat(64), fromAddress: "updates@example.test", senderName: "Example Team",
      text: "Hello".repeat(45000), html: "<p>Private alternative</p>".repeat(3000) + "<script>bad()</script>" };
    expect((await request("/internal/email", ingestSecret, "POST", rich)).status).toBe(201);
    const hits = await (await request(inboxPath + "&q=Example%20Team", "owner")).json();
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({sender: rich.fromAddress, senderName: rich.senderName});
    expect(hits[0].html).toBeUndefined();
    const mailPath = "/v1/messages/" + hits[0].id;
    const plain = await (await request(mailPath, "member")).json();
    expect(plain.text).toBe(rich.text);
    expect(plain.html).toBeUndefined();
    const formatted = await (await request(mailPath + "?format=html", "owner")).json();
    expect(formatted.html).toContain("Private alternative");
    expect(formatted.html).not.toContain("bad()");
    const [encryptedMail] = await db.select().from(messages).where(eq(messages.id,hits[0].id));
    expect(JSON.stringify(encryptedMail)).not.toContain("Private alternative");
    expect((await request(mailPath + "?format=html", "other")).status).toBe(404);
    expect((await request(mailPath, "other", "DELETE")).status).toBe(404);
    expect((await request(mailPath, "member", "DELETE")).status).toBe(403);
    expect((await request(mailPath, "owner", "DELETE")).status).toBe(204);
    expect((await request(mailPath, "owner")).status).toBe(404);
    expect(await (await request(inboxPath, "owner")).json()).toEqual(forwardedList);
    expect(forwardedList.every((item: { recipient: string }) => item.recipient === address)).toBe(true);
    expect(await (await request(inboxPath, "other")).json()).toEqual([]);
    // Removing proof immediately stops future deliveries, including new retries.
    await db
      .update(domains)
      .set({ verifiedAt: null })
      .where(eq(domains.id, domainId));
    expect(
      (await request("/internal/email", ingestSecret, "POST", mail)).status,
    ).toBe(404);
    expect((await request("/internal/email", ingestSecret, "POST", forwarded)).status).toBe(404);

    const value = "test-only secret";
    const login = {identityId:identity.id,service:"Example",username:"test-only username",password:value};
    const create = (service:string) => request("/v1/vault","owner","POST",{...login,service});
    expect((await create("https://name:password@example.com")).status).toBe(400);
    expect((await request("/v1/vault","other","POST",login)).status).toBe(404);
    expect((await request("/v1/vault","member","POST",login)).status).toBe(403);
    expect((await request("/v1/vault","owner","POST",{...login,loginEmail:"admin@example.test"})).status).toBe(422);
    const pair=await Promise.all([create("Example"),create(" example ")]);
    expect(pair.map(r=>r.status).sort()).toEqual([201,409]);
    const saved=pair.find(r=>r.status===201)!;
    expect(saved.status).toBe(201);
    const metadata = await saved.json();
    expect(metadata.identityId).toBe(identity.id);
    expect(metadata.password).toBeUndefined();
    expect(metadata.username).toBeUndefined();
    const reuseService = await request("/v1/vault","owner","POST",{
      ...login,identityId:secondMailbox.id,
    });
    expect(reuseService.status).toBe(201);
    const accounts = await (await request("/v1/vault?service=EXAMPLE","owner")).json();
    expect(accounts.map((a:{identityId:string})=>a.identityId).sort())
      .toEqual([identity.id,secondMailbox.id].sort());
    await request("/v1/vault/"+(await reuseService.json()).id,"owner","DELETE");
    const second=await create("Another service");
    expect(second.status).toBe(201);
    const vaultResponse = await request("/v1/vault", "owner");
    expect(vaultResponse.headers.get("Content-Signal")).toBe("search=no, ai-train=no");
    expect(vaultResponse.headers.get("X-Robots-Tag")).toContain("noindex");
    const listing = await vaultResponse.text();
    expect(listing).not.toContain(login.username);
    expect(listing).not.toContain(value);
    await request("/v1/vault/"+(await second.json()).id,"owner","DELETE");
    const [cipher] = await db
      .select()
      .from(vaultEntries)
      .where(eq(vaultEntries.id, metadata.id));
    expect(JSON.stringify(cipher)).not.toContain(value);
    expect(JSON.stringify(cipher)).not.toContain(login.username);
    const path = "/v1/vault/" + metadata.id;
    expect((await request("/v1/vault", "member")).status).toBe(403);
    expect((await request(path, "member")).status).toBe(403);
    expect((await request(path, "other")).status).toBe(404);
    const details=await (await request(path,"owner")).json();
    expect(details.password).toBe(value);
    expect(details.username).toBe(login.username);
    expect((await request(path, "owner", "DELETE")).status).toBe(204);
    expect((await request(path, "owner")).status).toBe(404);
    const oldId=crypto.randomUUID();
    const encrypted=await encryptValue(vaultKey,cipher.workspaceId,oldId,value,"vault");
    await db.insert(vaultEntries).values({id:oldId,workspaceId:cipher.workspaceId,label:"Legacy",...encrypted});
    expect((await (await request("/v1/vault/"+oldId,"owner")).json()).value).toBe(value);
  });
  test("Vault hands off only the requested logins across a QA mailbox pool", async () => {
    const base = "/v1/vault";
    const path = base + "/reveal";
    const service = "qa.example.test";
    const filter = { service, confirmPlaintext: true };
    const post = (body: object, who = "owner") =>
      request(path, who, "POST", body, {});
    const reveal = async (body: object) => {
      const response = await post({ ...body, confirmPlaintext: true });
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      return response.json();
    };
    const list = (query: string) =>
      request(base + "?" + query, "owner", "GET", undefined, {});
    expect((await post(filter, "mcp-owner,vault:save")).status).toBe(401);
    expect((await request(path, "member", "POST", filter)).status).toBe(403);
    const stale = await post(filter, "no-org");
    expect(stale.status).toBe(403);
    expect((await stale.json()).clerk_error.reason).toBe(
      "reverification-error",
    );
    expect(
      (
        await request(path, "owner", "POST", filter, {
          "Content-Type": "text/plain",
        })
      ).status,
    ).toBe(415);
    for (const invalid of [
      { service },
      { ...filter, confirmPlaintext: false },
      { confirmPlaintext: true },
      { ...filter, size: 101 },
      { ...filter, workspaceId: other },
      { ...filter, inbox: "bad" },
      { ...filter, credentialIds: [] },
      {
        ...filter,
        accountIds: Array.from({ length: 101 }, () => crypto.randomUUID()),
      },
    ])
      expect((await post(invalid)).status).toBe(400);
    for (const query of [
      "inbox=bad",
      "sevice=qa.test",
      "service=a&service=b",
      "page=0",
    ])
      expect((await list(query)).status).toBe(400);

    const createPool = async (who: string, count: number) => {
      await request(base, who, "GET", undefined, {});
      const [ws] = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.clerkUserId, who + "-" + suffix));
      return db
        .insert(identities)
        .values(
          Array.from({ length: count }, () => ({
            workspaceId: ws.id,
            name: "QA",
            agent: "QA",
            email: crypto.randomUUID() + ".qa@eachid.email",
          })),
        )
        .returning();
    };
    const pool = await createPool("owner", 10);
    const [foreign] = await createPool("other", 1);
    const save = async (identityId: string, site: string, who = "owner") => {
      const res = await request(
        base,
        who,
        "POST",
        {
          identityId,
          service: site,
          username: "fixture-user-" + identityId,
          password: "fixture-password-" + identityId,
        },
        {},
      );
      expect(res.status).toBe(201);
      const row = await res.json();
      expect(res.headers.get("Location")).toBe(base + "/" + row.id);
      expect(row.accountId).toBeTruthy();
      return { id: row.id as string, accountId: row.accountId as string };
    };
    const saved = await Promise.all(pool.map((row) => save(row.id, service)));
    const extra = await save(pool[0].id, "other.example.test");
    const outside = await save(foreign.id, service, "other");
    const ids = saved.map((r) => r.id);
    const page = await (
      await list("page=1&service=https://www.QA.example.test/login")
    ).json();
    expect(page.total).toBe(10);
    expect(JSON.stringify(page)).not.toMatch(/fixture-|ciphertext|wrappedKey/);
    expect(
      await (await list("accountId=" + saved[0].accountId)).json(),
    ).toMatchObject([saved[0]]);
    expect(
      await (
        await list("inbox=" + pool[0].email + "&service=" + service)
      ).json(),
    ).toMatchObject([saved[0]]);
    expect(await (await list("id=" + outside.id)).json()).toEqual([]);
    for (const query of [
      "id=" + saved[0].accountId,
      "vaultId=" + ids[0],
      "inbox=" + pool[0].email + "&service=" + service,
    ]) {
      const result = await request(
        "/v1/inventory?" + query,
        "owner",
        "GET",
        undefined,
        {},
      );
      expect(await result.json()).toMatchObject({
        total: 1,
        items: [{ id: saved[0].accountId, vaultId: ids[0] }],
      });
    }
    const first = await reveal({ service, size: 4 });
    const rest = await reveal({ service, after: first.nextCursor });
    expect(first.items).toHaveLength(4);
    expect(rest.items).toHaveLength(6);
    expect(rest.nextCursor).toBeNull();
    expect([...first.items, ...rest.items].map((row) => row.id)).toEqual(
      [...ids].sort(),
    );
    expect(
      (await reveal({ inbox: pool[0].email.toUpperCase() })).items,
    ).toHaveLength(2);
    const login = {
      ...saved[0],
      identityId: pool[0].id,
      service,
      email: pool[0].email,
      username: "fixture-user-" + pool[0].id,
      password: "fixture-password-" + pool[0].id,
    };
    expect(await reveal({ service, inbox: pool[0].id })).toEqual({
      items: [login],
      nextCursor: null,
    });
    expect((await reveal({ accountIds: [saved[0].accountId] })).items).toEqual([
      login,
    ]);
    expect(
      (await reveal({ credentialIds: [ids[1], ids[0]] })).items[1],
    ).toEqual(login);
    expect((await reveal({ inbox: foreign.id })).items).toEqual([]);
    for (const selector of [
      { credentialIds: [ids[0], outside.id] },
      { accountIds: [saved[0].accountId, outside.accountId] },
      { service, credentialIds: [extra.id] },
    ]) {
      const result = await post({ ...selector, confirmPlaintext: true });
      expect(result.status).toBe(404);
      expect(await result.text()).not.toContain("fixture-");
    }
    for (const invalid of [
      { credentialIds: [ids[0], ids[0].toUpperCase()] },
      { credentialIds: ids, accountIds: [saved[0].accountId] },
      { credentialIds: ids, size: 1 },
    ])
      expect((await post({ ...filter, ...invalid })).status).toBe(400);
    await request(base + "/" + ids[0], "owner", "DELETE", undefined, {});
    expect(
      (await post({ ...filter, accountIds: [saved[0].accountId] })).status,
    ).toBe(404);
    const history = await db
      .select()
      .from(schema.activities)
      .where(eq(schema.activities.workspaceId, pool[0].workspaceId));
    expect(
      history.some(
        (r) =>
          r.action === "reveal_logins" &&
          r.identityId === pool[0].id &&
          r.success,
      ),
    ).toBe(true);
    expect(JSON.stringify(history)).not.toMatch(/fixture-|qa\.example\.test/);
    await db
      .update(vaultEntries)
      .set({ ciphertext: "bad" })
      .where(eq(vaultEntries.id, ids[1]));
    const failed = await post(filter);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("fixture-");
    const all = [...pool, foreign].map((r) => r.id);
    await db.delete(vaultEntries).where(inArray(vaultEntries.identityId, all));
    await db.delete(identities).where(inArray(identities.id, all));
  });
});

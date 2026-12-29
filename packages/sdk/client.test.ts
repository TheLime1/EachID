import { test, expect } from "bun:test";
import { createHmac } from "node:crypto";
import { EachID, verifyWebhook } from "./index";

test("SDK refreshes tokens, preserves retry keys and only edits labels", async () => {
  const seen: {
    url: string;
    method: string;
    auth: string | null;
    key: string | null;
    body: string;
  }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      seen.push({
        url: req.url,
        method: req.method,
        auth: req.headers.get("Authorization"),
        key: req.headers.get("Idempotency-Key"),
        body: await req.text(),
      });
      return Response.json({});
    },
  });
  try {
    let n = 0;
    const api = new EachID(async () => "test-" + ++n, server.url.origin);
    const id = crypto.randomUUID();
    await api.createAgent({ name: "One", email: "one@example.test" }, id);
    await api.updateAgent(id, { name: "New" });
    await api.listMessages({ inbox: id, q: "a&b" });
    expect(seen[0]?.key).toBe(id);
    expect(seen[1]?.method).toBe("PATCH");
    expect(JSON.parse(seen[1]!.body)).toEqual({ name: "New", agent: "New" });
    expect(seen[2]?.auth).toBe("Bearer test-3");
    expect(new URL(seen[2]!.url).searchParams.get("q")).toBe("a&b");
    await api.browserKeyStatus();
    await api.setBrowserKey("test-browser-key");
    await api.removeBrowserKey();
    expect(seen.slice(3).map(({ method, url, body }) => [method, new URL(url).pathname, body])).toEqual([
      ["GET", "/v1/browser/key", ""],
      ["POST", "/v1/browser/key", JSON.stringify({ apiKey: "test-browser-key" })],
      ["DELETE", "/v1/browser/key", ""],
    ]);
    expect(() => api.readMessage("../vault")).toThrow();
    expect(() => new EachID("secret", "http://example.test")).toThrow();
  } finally {
    server.stop(true);
  }
});
test("mailbox reuse, message waits and read receipts, standalone Vault and monthly usage", async () => {
  const inbox = crypto.randomUUID();
  const idempotencyKey = crypto.randomUUID();
  const since = "2026-12-01T00:00:00.000Z";
  const calls: unknown[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url);
      const raw = await req.text();
      calls.push([req.method, url.pathname + url.search, raw ? JSON.parse(raw) : null]);
      if (url.pathname.endsWith("/wait"))
        return Response.json({ timedOut: true, message: null });
      return Response.json({ updated: 3 });
    },
  });
  try {
    const api = new EachID("fixture", server.url.origin);
    await api.forwarding();
    await api.enableForwarding();
    await api.setInboxPreferences({ automatic: true });
    const input = { service: "demo.test", idempotencyKey, reuse: false };
    await api.provisionInboxes(input);
    const wait = { sender: "demo.test", since, timeoutSeconds: 60 };
    expect(await api.waitForMessage(inbox, wait)).toEqual({ timedOut: true, message: null });
    expect(await api.markAllAsRead(inbox)).toEqual({ updated: 3 });
    await api.markAllAsRead();
    await api.listVault({ standalone: true });
    await api.listVault({ inbox, service:"qa.test" });
    await api.cloudUsage("2026-12");
    expect(calls).toEqual([
      ["GET", "/v1/forwarding", null],
      ["POST", "/v1/forwarding/enable", {}],
      ["PATCH", "/v1/inboxes/preferences", { automatic: true }],
      ["POST", "/v1/inboxes/provision", input],
      ["POST", "/v1/messages/wait", { inbox, ...wait }],
      ["POST", "/v1/messages/read-all", { inbox }],
      ["POST", "/v1/messages/read-all", {}],
      ["GET", "/v1/vault?page=1&standalone=1", null],
      ["GET", "/v1/vault?page=1&inbox="+inbox+"&service=qa.test", null],
      ["GET", "/v1/browser/usage?month=2026-12", null],
    ]);
    expect(() => api.markAllAsRead("")).toThrow();
    expect(() => api.waitForMessage(inbox, { timeoutSeconds: 61 })).toThrow();
  } finally {
    server.stop(true);
  }
});
test("inventory sends only metadata and reports a linked Vault login conflict", async () => {
  const id = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  const criteria = {
    inbox: identityId,
    page: 2,
    size: 5,
    q: "a&b",
    service: "example.org",
    method: "sso",
    status: "pending",
  } as const;
  const calls: [string, string, Record<string, string>, unknown][] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url);
      const body = await req.text();
      calls.push([
        req.method,
        url.pathname,
        Object.fromEntries(url.searchParams),
        body ? JSON.parse(body) : null,
      ]);
      if (calls.length === 4)
        return Response.json({ error: "Linked login" }, { status: 409 });
      return Response.json({ id }, { status: req.method === "POST" ? 201 : 200 });
    },
  });
  try {
    const api = new EachID("fixture", server.url.origin);
    const input = { ...criteria, identityId, password: "excluded", username: "agent" };
    await api.listInventory(input);
    await api.createInventoryEntry(input);
    await api.updateInventoryEntry(id, { ...input, username: null, status: "active" });
    await expect(api.deleteInventoryEntry(id)).rejects.toMatchObject({ status: 409 });
    expect(await api.deleteInventoryEntry(id)).toEqual({ id });
    const path = "/v1/inventory";
    expect(calls).toEqual([
      ["GET", path, { ...criteria, page: "2", size: "5" }, null],
      ["POST", path, {}, { identityId, service: "example.org", method: "sso", status: "pending", username: "agent" }],
      ["PATCH", path + "/" + id, {}, { method: "sso", status: "active", username: null }],
      ["DELETE", path + "/" + id, {}, null],
      ["DELETE", path + "/" + id, {}, null],
    ]);
    expect(() => api.listInventory({ inbox: "invalid" })).toThrow();
    expect(() => api.deleteInventoryEntry("../vault")).toThrow();
  } finally {
    server.stop(true);
  }
});

test("webhook tests use a bodyless POST and never retry", async () => {
  const hookId = crypto.randomUUID();
  const event = { id: crypto.randomUUID(), delivered: true } as const;
  const calls: string[][] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      calls.push([req.method, new URL(req.url).pathname, await req.text()]);
      return calls.length === 1
        ? Response.json(event)
        : Response.json({ error: "Rate limited" }, { status: 429 });
    },
  });
  try {
    const api = new EachID("fixture", server.url.origin);
    expect(await api.testWebhook(hookId)).toEqual(event);
    await expect(api.testWebhook(hookId)).rejects.toMatchObject({ status: 429 });
    const request = ["POST", "/v1/webhooks/" + hookId + "/test", ""];
    expect(calls).toEqual([request, request]);
    expect(() => api.testWebhook("../vault")).toThrow();
  } finally {
    server.stop(true);
  }
});

test("webhook signatures cover the original bytes and timestamp", async () => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = '{"value":"é"}';
  const signature = createHmac("sha256", "test")
    .update(timestamp + "." + body)
    .digest("hex");
  const h = new Headers({
    "EachID-Timestamp": timestamp,
    "EachID-Signature": "sha256=" + signature,
  });
  expect(await verifyWebhook("test", body, h)).toBe(true);
  expect(await verifyWebhook("test", body + " ", h)).toBe(false);
  h.set("EachID-Timestamp", "1");
  expect(await verifyWebhook("test", body, h)).toBe(false);
});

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
    expect(() => api.readMessage("../vault")).toThrow();
    expect(() => new EachID("secret", "http://example.test")).toThrow();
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
    const input = { ...criteria, identityId, password: "excluded" };
    await api.listInventory(input);
    await api.createInventoryEntry(input);
    await api.updateInventoryEntry(id, { ...input, status: "active" });
    await expect(api.deleteInventoryEntry(id)).rejects.toMatchObject({ status: 409 });
    expect(await api.deleteInventoryEntry(id)).toEqual({ id });
    const path = "/v1/inventory";
    expect(calls).toEqual([
      ["GET", path, { ...criteria, page: "2", size: "5" }, null],
      ["POST", path, {}, { identityId, service: "example.org", method: "sso", status: "pending" }],
      ["PATCH", path + "/" + id, {}, { method: "sso", status: "active" }],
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

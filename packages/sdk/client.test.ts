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

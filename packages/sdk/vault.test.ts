import { expect, test } from "bun:test";
import { EachID } from "./index";

test("a new SDK session can access saved logins without a separate unlock", async () => {
  const id = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const service = "example.test";
  const username = "fixture-user";
  const password = "  fixture-password  ";
  const replacement = { revision: 1, reason: "change", password: "new-password" } as const;
  const calls: unknown[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.text();
      calls.push([req.method, url.pathname + url.search,
        req.headers.get("authorization"), body ? JSON.parse(body) : null]);
      const row = { id, identityId, label: service, revision: 1, username, password };
      if (url.pathname.endsWith("/reveal"))
        return Response.json({
          items: [{ ...row, accountId, service, email: "fixture@example.test" }],
          nextCursor: null,
        });
      if (req.method === "POST") return Response.json({ id });
      if (req.method === "PATCH") return Response.json({ id, identityId, revision: 2 });
      return Response.json(row);
    },
  });
  try {
    const api = new EachID("first", server.url.origin);
    const input = { identityId, service: "https://www.example.test/private", username, password, extra: "omit" };
    expect((await api.saveAccount(input)).id).toBe(id);
    const second = new EachID("second", server.url.origin);
    expect(await second.revealAccount(id)).toEqual({ username, password });
    const bot = new EachID("bot", server.url.origin);
    const request = { credentialIds: [id], service, confirmPlaintext: true as const };
    expect((await bot.revealAccounts(request)).items[0]).toMatchObject({ id, username, password, service });
    expect((await second.updatePassword(id, replacement)).revision).toBe(2);
    expect(calls).toEqual([
      ["POST", "/v1/vault", "Bearer first", { identityId, service, username, password }],
      ["GET", "/v1/vault/" + id, "Bearer second", null],
      ["POST", "/v1/vault/reveal", "Bearer bot", request],
      ["PATCH", "/v1/vault/" + id + "/password", "Bearer second", replacement],
    ]);
  } finally {
    server.stop(true);
  }
});

test("reject misdirected reads and never transmit an obsolete local secret as a token", async () => {
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requests++;
      return Response.json({ id: crypto.randomUUID(), identityId: null, value: "other" });
    },
  });
  try {
    const invalid = new EachID("eid_local_fixture", server.url.origin);
    await expect(invalid.listVault()).rejects.toThrow("Invalid EachID API token");
    const api = new EachID("fixture", server.url.origin);
    await expect(api.revealAccount("../inventory")).rejects.toThrow();
    expect(requests).toBe(0);
    await expect(api.revealAccount(crypto.randomUUID())).rejects.toThrow("Incorrect Vault entry");
    expect(requests).toBe(1);
  } finally {
    server.stop(true);
  }
});

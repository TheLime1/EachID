import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { connectLocal } from "./connect";

test("setup exchanges one local code and leaves the browser without a bearer token", async () => {
  const code = "a".repeat(43);
  const token = "eid_vlt_" + "b".repeat(43);
  let challenge = "";
  let count = 0;
  let saved: unknown;
  const api = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const body = await req.json() as {code:string; verifier:string};
      if (new URL(req.url).pathname !== "/local-vault/exchange" || body.code !== code ||
          createHash("sha256").update(body.verifier).digest("base64url") !== challenge)
        return new Response(null, { status: 400 });
      count++;
      return Response.json({ token });
    },
  });
  let url = "";
  try {
    const done = connectLocal(link => { url = link; }, async grant => { saved = grant; }, api.url.origin);
    const browser = new URL(url);
    expect(browser.origin).toBe("https://eachid.dev");
    const [port, state, hash] = browser.searchParams.get("connect")!.split(".");
    challenge = hash;
    const callback = "http://127.0.0.1:" + port + "/callback?code=" + code + "&state=";
    expect((await fetch(callback + "incorrect")).status).toBe(400);
    expect(count).toBe(0);
    const response = await fetch(callback + state);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(token);
    await done;
    expect(saved).toEqual({token});
    expect(count).toBe(1);
  } finally {
    api.stop(true);
  }
});

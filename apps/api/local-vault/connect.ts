import { createHash, randomBytes } from "node:crypto";
import { productionApi } from "../../../packages/sdk";
import { pairing } from "./login";

// Authorization code with PKCE. Listen on an ephemeral IPv4 loopback port only.
// Only the challenge and state travel to the browser, never the verifier or token.
export async function connectLocal(
  open: (url: string) => void,
  save: (grant: { token: string }) => Promise<void>,
  api = productionApi,
) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let finish!: () => void;
  let fail!: () => void;
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = () => reject(new Error("Pairing failed"));
  });
  let used = false;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req, listener) {
      const url = new URL(req.url);
      const code = url.searchParams.get("code");
      if (used || req.method !== "GET" || req.headers.get("host") !== "127.0.0.1:" + listener.port ||
          url.pathname !== "/callback" || url.searchParams.get("state") !== state ||
          !code || !/^[A-Za-z0-9_-]{43}$/.test(code)) return new Response(null, { status: 400 });
      used = true;
      const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" };
      try {
        const response = await fetch(api + "/local-vault/exchange", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, verifier }),
        });
        if (!response.ok) throw Error();
        const { token } = await response.json() as { token: string };
        await save(pairing.parse({ token }));
        finish();
        return new Response("EachID connected to local Codex. You can close this tab.", { headers });
      } catch {
        fail();
        return new Response("Pairing failed. Restart EachID Vault Setup.", { headers, status: 400 });
      }
    },
  });
  const timer = setTimeout(fail, 5 * 60_000);
  try {
    open("https://eachid.dev/workspace?view=API&connect=" + [server.port, state, challenge].join("."));
    await done;
  } finally {
    clearTimeout(timer);
    await server.stop();
  }
}

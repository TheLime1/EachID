import { expect, spyOn, test } from "bun:test";
import worker from "./edge";
import config from "./cloudflare.config";
import { botDirectory } from "./bot-directory";

const assets = {
  ASSETS: {
    fetch: async (request: Request) => {
      const path = new URL(request.url).pathname;
      return new Response(
        path.endsWith(".md")
          ? "# Docs\n\n## Agents\nRegister your profile."
          : "<html></html>",
      );
    },
  },
};
test("nested documentation reaches the Worker before static HTML redirects", () => {
  expect(config.worker.assets.runWorkerFirst).toContain("/docs/*");
});

test("key management requires the dashboard and forwards only the session and server credential", async () => {
  const origin = "https://eachid.dev";
  const path = "/workspace/keys";
  const env = { ...assets, DASHBOARD_SECRET: crypto.randomUUID() };
  function request(method: string, extra = {}, suffix = "") {
    return new Request(origin + path + suffix, {
      method,
      headers: {
        Origin: origin, "Sec-Fetch-Site": "same-origin",
        Authorization: "Bearer session", "Content-Type": "application/json",
        Cookie: "unrelated=yes", "X-EachID-Dashboard": "untrusted",
        ...extra,
      },
      body: method === "POST" ? "{}" : undefined,
    });
  }
  const upstream = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ clerk_error: { reason: "reverification-error" } }, {status: 403}))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.redirect("https://example.test/blocked", 307));
  try {
    for (const req of [
      request("GET", { "Sec-Fetch-Site": "cross-site" }),
      request("POST", { Origin: "https://example.test" }),
      request("GET", { Authorization: "Bearer eid_vlt_example" }),
      request("GET", { Authorization: "" }), request("DELETE"), request("PATCH"),
      request("GET", {}, "?anything"), request("DELETE", {}, "/invalid"),
    ]) expect((await worker.fetch(req, env)).status).toBe(403);
    expect((await worker.fetch(request("GET"), assets)).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
    const list = await worker.fetch(request("GET"), env);
    expect(list.status).toBe(200);
    expect(list.headers.get("Cache-Control")).toContain("no-store");
    expect(list.headers.has("X-EachID-Dashboard")).toBe(false);
    const challenge = await worker.fetch(request("POST"), env);
    expect(challenge.status).toBe(403);
    expect(await challenge.text()).toContain("reverification-error");
    expect((await worker.fetch(request("DELETE", {}, "/" + crypto.randomUUID()), env)).status).toBe(204);
    const redirected = await worker.fetch(request("GET"), env);
    expect(redirected.status).toBe(502);
    expect(redirected.headers.has("Location")).toBe(false);
    expect(upstream).toHaveBeenCalledTimes(4);
    for (const [url, options] of upstream.mock.calls) {
      expect(String(url)).toStartWith("https://api.eachid.dev" + path);
      const headers = new Headers(options?.headers);
      expect(headers.get("Cookie")).toBeNull();
      expect(headers.get("Authorization")).toBe("Bearer session");
      expect(headers.get("X-EachID-Dashboard") === env.DASHBOARD_SECRET).toBe(true);
      expect(options?.redirect).toBe("manual");
      if (options?.method === "POST") expect(await new Response(options.body).text()).toBe("{}");
    }
  } finally {
    upstream.mockRestore();
  }
});

test("app entry points deny framing and preserve existing asset policies", async () => {
  for (const path of ["/", "/docs", "/workspace?view=Overview", "/benchmark?id=test", "/benchmark/run"]) {
    const response = await worker.fetch(new Request("https://eachid.dev" + path), {
      ASSETS: { fetch: async () => new Response("", {
        headers: { "Content-Security-Policy": "script-src 'self'" },
      }) },
    });
    const policy = response.headers.get("Content-Security-Policy");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  }
});

test("skill downloads and release metadata revalidate before reuse", async () => {
  for (const file of ["index.json", "versions.json", "eachid/SKILL.md", "eachid-accounts/SKILL.md"]) {
    const response = await worker.fetch(new Request("https://eachid.dev/.well-known/agent-skills/" + file), assets);
    expect(response.headers.get("cache-control")).toContain("must-revalidate");
  }
});

test("Markdown is negotiated only on public documentation pages", async () => {
  const get = (path: string, accept: string) =>
    worker.fetch(
      new Request("https://eachid.dev" + path, { headers: { Accept: accept } }),
      assets,
    );
  expect(await (await get("/", "text/markdown")).text()).toContain("# Docs");
  expect(
    await (await get("/", "text/html,text/markdown;q=0.3")).text(),
  ).toContain("<html>");
  expect(await (await get("/workspace", "text/markdown")).text()).toContain(
    "<html>",
  );
});
test("DNS consent callback keeps codes out of HTML, analytics and referrers", async () => {
  const response = await worker.fetch(
    new Request("https://eachid.dev/workspace/cloudflare?code=oneTimeCode&state=currentState"),
    assets,
  );
  const page = await response.text();
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(page).not.toContain("oneTimeCode");
  expect(page).not.toContain("currentState");
  expect(page).toContain('pending.state === params.get("state")');
  expect(page).toContain('location.replace("/workspace?view=Domains")');
});

test("public search returns relevant documentation", async () => {
  const res = await worker.fetch(
    new Request("https://eachid.dev/.well-known/search?q=profile", {
      headers: { Accept: "application/json" },
    }),
    assets,
  );
  const data = (await res.json()) as { results: { text: string }[] };
  expect(data.results.length).toBeGreaterThan(0);
  expect(data.results[0].text).toContain("/oauth/register");
  expect(res.headers.get("Content-Signal")).toContain("ai-train=no");
});

test("the local index finds exact tools and REST operations without a network or workspace lookup", async () => {
  for (const [query, expected] of [
    ["get_otp", "get_otp"],
    ["EachID Accounts", "EachID Accounts"],
    ["GET /v1/messages", "GET /v1/messages"],
  ]) {
    const response = await worker.fetch(
      new Request(
        "https://eachid.dev/docs/search?q=" + encodeURIComponent(query),
        {
          headers: {
            Accept: "application/json",
            Authorization: "Bearer ignored",
          },
        },
      ),
      {
        ASSETS: {
          fetch: async () => {
            throw new Error("Unexpected fetch");
          },
        },
      },
    );
    const data = await response.json();
    expect(data.results[0].title).toBe(expected);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Signal")).toContain("ai-train=no");
    expect(JSON.stringify(data)).not.toContain("Bearer ignored");
  }
});

test("public Markdown advertises discovery, preference, direct URL and estimated tokens", async () => {
  for (const [slug, file] of [
    ["/", "/index.md"],
    ["/docs", "/developer.md"],
    ["/docs/api", "/api.md"],
    ["/pricing/", "/pricing.md"],
    ["/benchmark/", "/benchmark.md"],
    ["/blog", "/blog.md"],
    ["/blog/eachid-vs-agentmail", "/blog/eachid-vs-agentmail.md"],
  ]) {
    const response = await worker.fetch(
      new Request("https://eachid.dev" + slug, {
        headers: { Accept: "text/markdown" },
      }),
      {
        ASSETS: {
          async fetch(request) {
            expect(new URL(request.url).pathname).toBe(file);
            return new Response("012345678", {
              headers: { "Content-Length": "9" },
            });
          },
        },
      },
    );
    expect(response.headers.get("Content-Location")).toBe(file);
    expect(response.headers.get("Content-Signal")).toContain("ai-train=yes");
    expect(response.headers.get("X-Markdown-Tokens")).toBe("3");
    expect(response.headers.get("Vary")).toContain("Accept");
    expect(response.headers.get("Link")).toContain("/llms.txt");
  }
  const exercise = await worker.fetch(new Request("https://eachid.dev/benchmark?id=private"),assets);
  expect(exercise.headers.get("X-Robots-Tag")).toContain("noindex");
  expect(exercise.headers.get("Cache-Control")).toContain("no-store");
  const workspace = await worker.fetch(
    new Request("https://eachid.dev/workspace?inbox=private"),
    assets,
  );
  expect(workspace.headers.get("X-Robots-Tag")).toContain("noindex");
  expect(workspace.headers.get("Cache-Control")).toContain("no-store");
  expect(workspace.headers.get("Content-Signal")).toBe(
    "search=no, ai-input=no, ai-train=no",
  );
  expect(workspace.headers.get("Access-Control-Allow-Origin")).toBeNull();
});

test("public HTML and agent guides agree with the crawler preferences", async () => {
  const robots = await Bun.file(
    new URL("./public/robots.txt", import.meta.url),
  ).text();
  const policy = "search=yes, ai-input=yes, ai-train=yes";
  const general = robots.split("User-agent: Cloudflare-Verifier")[0]!;
  expect(general).toContain("Content-Signal: " + policy);
  for (const path of ["/workspace", "/v1/", "/oauth/"])
    expect(general).toContain("Disallow: " + path);
  for (const path of [
    "/",
    "/docs/api",
    "/.well-known/agent-skills/eachid/SKILL.md",
    "/.well-known/agent-skills/eachid-accounts/SKILL.md",
    "/llms.txt",
  ]) {
    const response = await worker.fetch(
      new Request("https://eachid.dev" + path),
      assets,
    );
    expect(response.headers.get("Content-Signal")).toBe(policy);
  }
});

test("agent auth discovery describes the independent profile flow only", async () => {
  const res = await worker.fetch(
    new Request("https://eachid.dev/.well-known/oauth-authorization-server"),
    assets,
  );
  const data = await res.json();
  expect(data.agent_auth.skill).toBe("https://eachid.dev/auth.md");
  expect(data.agent_auth.registration_endpoint).toBe(
    data.registration_endpoint,
  );
  expect(data.agent_auth.scopes_supported).toEqual(["agent:profile"]);
});

test("search advertises QUERY formats and serves Markdown to agents", async () => {
  const url = "https://eachid.dev/.well-known/search";
  for (const [type, body] of [
    ["application/json", '{"q":"profile"}'],
    ["text/plain", "profile"],
  ]) {
    const response = await worker.fetch(
      new Request(url, {
        method: "QUERY",
        body,
        headers: { "Content-Type": type },
      }),
      assets,
    );
    expect(response.headers.get("Accept-Query")).toContain(type);
    expect(await response.text()).toContain('# Search results for: "profile"');
  }
  const response = await worker.fetch(
    new Request(url, { method: "HEAD" }),
    assets,
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("");
});

test("HTML canonicals resolve directly and preserve query strings when normalized", async () => {
  const url = "https://eachid.dev/blog/eachid-vs-agentmail";
  const direct = await worker.fetch(new Request(url), {
    ASSETS: {
      async fetch(request) {
        expect(request.url).toBe(url + "/");
        return new Response("ok");
      },
    },
  });
  expect(direct.status).toBe(200);
  const duplicate = await worker.fetch(new Request(url + "/?ref=docs"), assets);
  expect(duplicate.status).toBe(308);
  expect(duplicate.headers.get("Location")).toBe(url + "?ref=docs");
  const md = await worker.fetch(new Request(url + ".md"), assets);
  expect(md.headers.get("Link")).toContain("<" + url + '>; rel="canonical"');
});

test("agent search finds comparisons in the public index", async () => {
  const response = await worker.fetch(
    new Request("https://eachid.dev/docs/search?q=MailSlurp", {
      headers: { Accept: "application/json" },
    }),
    assets,
  );
  expect(await response.text()).toContain("/blog/eachid-vs-mailslurp");
});

test("the directory proxy preserves signed bytes and forwards no caller data", async () => {
  const url =
    "https://eachid.dev/.well-known/http-message-signatures-directory";
  const headers = {
    "Content-Type": "application/http-message-signatures-directory+json",
    "Content-Digest": "sha-256=:dGVzdA==:",
    "Signature-Input": 'sig1=("@authority";req "content-digest")',
    Signature: "sig1=:dGVzdA==:",
  };
  const bytes = '{"keys":[ ]}\n';
  for (const method of ["GET", "HEAD"]) {
    const response = await botDirectory(
      new Request(url + "?q=ignore", {
        method,
        headers: { Cookie: "private", Authorization: "private" },
      }),
      async (target, init) => {
        expect(target).toBe("https://api.eachid.dev/web-bot-auth/directory");
        expect(init.redirect).toBe("manual");
        expect(init.headers).toEqual({ Accept: headers["Content-Type"] });
        return new Response(bytes, {
          headers: { ...headers, "Set-Cookie": "private" },
        });
      },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(method === "GET" ? bytes : "");
    for (const [name, value] of Object.entries(headers))
      expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get("set-cookie")).toBeNull();
  }
  expect(
    (
      await botDirectory(new Request(url), async () =>
        Response.json({ keys: [] }),
      )
    ).status,
  ).toBe(503);
  expect(
    (
      await botDirectory(new Request(url), async () =>
        Response.redirect("https://example.com"),
      )
    ).status,
  ).toBe(503);
  expect(
    (
      await worker.fetch(
        new Request(url.replace("eachid.dev", "example.com")),
        assets,
      )
    ).status,
  ).toBe(404);
  expect(
    (await worker.fetch(new Request(url, { method: "POST" }), assets)).status,
  ).toBe(405);
});

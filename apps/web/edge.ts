import { botDirectory, directoryPath } from "./bot-directory";
import { profileAuthorization } from "@eachid/contracts/profile-auth";
import { searchPublicDocs } from "./public-search";

declare const __MARKDOWN_TOKENS__: Record<string, number>;
const markdownTokens =
  typeof __MARKDOWN_TOKENS__ === "undefined" ? {} : __MARKDOWN_TOKENS__;

interface Assets {
  fetch(request: Request): Promise<Response>;
}
const home = "https://eachid.dev";
const issuer = "https://api.eachid.dev";
const contentPolicy = "search=yes, ai-input=yes, ai-train=yes";
const privatePolicy = "search=no, ai-input=no, ai-train=no";
const discoveryLinks = [
  '</.well-known/agent-skills/index.json>; rel="agent-skills"; type="application/json"',
  '</.well-known/agent-skills/eachid/SKILL.md>; rel="service-doc"; type="text/markdown"',
  '</.well-known/agent-skills/eachid-accounts/SKILL.md>; rel="service-doc"; type="text/markdown"',
  '</.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"',
  '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
  '</openapi.json>; rel="service-desc"; type="application/json"',
  '</docs>; rel="service-doc"',
  '</auth.md>; rel="service-doc"; type="text/markdown"',
  '</llms.txt>; rel="describedby"; type="text/plain"',
  '</.well-known/agent-card.json>; rel="agent-card"; type="application/json"',
  '<https://api.eachid.dev/.well-known/oauth-protected-resource/mcp>; rel="oauth-protected-resource"',
  '</.well-known/search>; rel="search"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</.well-known/ard.json>; rel="ard"',
].join(", ");
const publicHeaders = {
  "Content-Signal": contentPolicy,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers":
    "Link, Content-Location, Content-Signal, X-Markdown-Tokens, Accept-Query",
};
const searchHeaders = {
  ...publicHeaders,
  "Content-Signal": "search=yes, ai-input=yes, ai-train=no",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
  Link: '</developer.md>; rel="service-doc"; type="text/markdown"',
  "Accept-Query": "text/plain, application/json",
  Vary: "Accept",
};

function quality(accept: string, type: string) {
  const item = accept
    .toLowerCase()
    .split(",")
    .map((x) => x.trim().split(";"))
    .find(([media]) => media === type);
  if (!item) return 0;
  const q = item
    .slice(1)
    .map((x) => x.trim())
    .find((x) => x.startsWith("q="));
  const weight = q ? Number(q.slice(2)) : 1;
  return weight >= 0 && weight <= 1 ? weight : 0;
}

async function search(request: Request) {
  const url = new URL(request.url);
  let query = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";
  if (request.method === "QUERY") {
    const reader = request.body?.getReader();
    if (!reader)
      return Response.json({ error: "Missing query" }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
    try {
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const body = new TextDecoder().decode(bytes);
      const type = request.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();
      if (type === "text/plain") query = body.trim();
      else if (type === "application/json") {
        const payload = JSON.parse(body);
        query = payload?.q ?? payload?.query;
      } else return new Response(null, { status: 415, headers: searchHeaders });
      if (typeof query !== "string" || !query.trim())
        return Response.json(
          { error: "Missing search query" },
          { status: 400 },
        );
    } catch {
      return Response.json(
        { error: "Expected JSON with a query string" },
        { status: 400 },
      );
    }
  }
  if (query.length > 256)
    return Response.json(
      { error: "Query exceeds 256 characters" },
      { status: 400 },
    );
  const results = searchPublicDocs(query.trim());
  const accept = request.headers.get("Accept") ?? "";
  return quality(accept, "text/markdown") >= quality(accept, "application/json")
    ? new Response(
        "# Search results for: " +
          JSON.stringify(query.replace(/[\r\n]/g, " ")) +
          "\n\n" +
          (results
            .map(
              (r) =>
                "## " +
                r.title +
                "\n\n" +
                r.text.replace(/^##? .+\n/, "") +
                "\n\nSource: " +
                r.url,
            )
            .join("\n\n") || "No matching public documentation."),
        {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            ...searchHeaders,
          },
        },
      )
    : Response.json({ results }, { headers: searchHeaders });
}
export default {
  async fetch(request: Request, env: { ASSETS: Assets; DASHBOARD_SECRET?: string }) {
    const url = new URL(request.url);
    if (url.pathname === "/workspace/keys" || url.pathname.startsWith("/workspace/keys/")) {
      const headers = { "Cache-Control": "private, no-store", "Content-Signal": privatePolicy };
      const auth = request.headers.get("Authorization") ?? "";
      const allowed = url.pathname === "/workspace/keys"
        ? ["GET", "POST"].includes(request.method)
        : request.method === "DELETE" && /^\/workspace\/keys\/[a-f0-9-]{36}$/i.test(url.pathname);
      if (!allowed || url.search || request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
          (request.method !== "GET" && request.headers.get("Origin") !== url.origin) ||
          !/^Bearer \S+$/i.test(auth) || auth.slice(7).startsWith("eid_vlt_"))
        return new Response(null, { status: 403, headers });
      if (!env.DASHBOARD_SECRET || env.DASHBOARD_SECRET.length < 32)
        return new Response(null, { status: 503, headers });
      const upstream = await fetch(issuer + url.pathname, {
        method: request.method,
        headers: {
          Authorization: auth,
          "X-EachID-Dashboard": env.DASHBOARD_SECRET,
          "Content-Type": request.headers.get("Content-Type") ?? "",
        },
        body: request.method === "POST" ? request.body : null,
        // Never forward the dashboard credential to a redirect target.
        redirect: "manual",
      }).catch(() => null);
      if (!upstream || (upstream.status >= 300 && upstream.status < 400))
        return new Response(null, { status: 502, headers });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { ...headers, "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
      });
    }
    if (url.pathname === "/workspace/cloudflare") {
      // Consume the callback before loading the app, analytics or third-party
      // scripts. Only a transaction started in this tab may receive the code.
      const nonce = crypto.randomUUID();
      return new Response(`<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">
        <title>Returning to EachID</title><script nonce="${nonce}">
        try {
          const params = new URLSearchParams(location.search);
          const pending = JSON.parse(sessionStorage.getItem("eachid.dns") || "null");
          if (pending && pending.state && pending.state === params.get("state")) {
            sessionStorage.setItem("eachid.dns.result", JSON.stringify({
              ...pending, code: params.get("code")
            }));
          }
          sessionStorage.removeItem("eachid.dns");
        } finally {
          location.replace("/workspace?view=Domains");
        }
        </script>Returning to your domains…`, { headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-store",
          "Content-Signal": privatePolicy,
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-" + nonce + "'",
          "X-Robots-Tag": "noindex, nofollow, noarchive",
        }});
    }
    if (
      url.pathname === "/.well-known/search" ||
      url.pathname === "/docs/search"
    ) {
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            ...searchHeaders,
            Allow: "GET, HEAD, QUERY, OPTIONS",
            "Access-Control-Allow-Methods": "GET, HEAD, QUERY, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Accept",
          },
        });
      if (request.method === "HEAD") {
        const result = await search(request);
        return new Response(null, result);
      }
      if (["GET", "QUERY"].includes(request.method)) return search(request);
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD, QUERY, OPTIONS" },
      });
    }
    if (url.pathname === "/v1/agent-profile") {
      if (!["GET", "HEAD", "DELETE"].includes(request.method))
        return new Response(null, {
          status: 405,
          headers: { Allow: "GET, HEAD, DELETE" },
        });
      const auth = request.headers.get("Authorization") ?? "";
      const headers = new Headers();
      if (/^Bearer eachid_at_[\w-]{43}$/i.test(auth))
        headers.set("Authorization", auth);
      const api = await fetch(issuer + "/v1/agent-profile", {
        method: request.method,
        headers,
        redirect: "manual",
      }).catch(() => null);
      if (!api || (api.status >= 300 && api.status < 400)) {
        return Response.json(
          { error: "Profile service unavailable" },
          {
            status: 502,
            headers: { "Cache-Control": "no-store" },
          },
        );
      }
      const response = new Response(api.body, api);
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Content-Signal", privatePolicy);
      if (response.status === 401)
        response.headers.set(
          "WWW-Authenticate",
          'Bearer resource_metadata="' +
            home +
            '/.well-known/oauth-protected-resource", scope="agent:profile"',
        );
      return response;
    }
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    if (url.pathname === directoryPath) return botDirectory(request);
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return Response.json(profileAuthorization, { headers: publicHeaders });
    if (url.pathname === "/.well-known/oauth-protected-resource")
      return Response.json(
        {
          resource: home,
          authorization_servers: [issuer],
          scopes_supported: ["agent:profile"],
          bearer_methods_supported: ["header"],
          resource_documentation: home + "/auth.md",
        },
        { headers: publicHeaders },
      );
    const path = url.pathname;
    const page =
      path === "/"
        ? "/index.md"
        : /^\/docs\/api\/?$/.test(path)
          ? "/api.md"
        : /^\/docs\/?$/.test(path)
          ? "/developer.md"
          : /^\/benchmark\/?$/.test(path)
            ? "/benchmark.md"
          : /^\/pricing\/?$/.test(path)
            ? "/pricing.md"
            : /^\/(?:terms|privacy)\/?$/.test(path) ? path.replace(/\/$/, "") + ".md"
            : /^\/blog(?:\/[a-z0-9-]+)?\/?$/.test(path)
              ? path.replace(/\/$/, "") + ".md"
              : undefined;
    const accept = request.headers.get("Accept") ?? "";
    const markdownQuality = quality(accept, "text/markdown");
    const markdown =
      page &&
      markdownQuality > 0 &&
      markdownQuality >= quality(accept, "text/html");
    // Prerendered files live in folders. Serve their slashless canonical URLs directly.
    if (page && !markdown && path !== "/" && path.endsWith("/")) {
      url.pathname = path.slice(0, -1);
      return new Response(null, {
        status: 308,
        headers: { Location: url.href, Vary: "Accept" },
      });
    }
    const asset = path === "/benchmark/run" || path === "/docs/verified-websites"
      ? path + "/" : markdown ? page : page && path !== "/" ? path + "/" : path;
    const origin = await env.ASSETS.fetch(
      asset && asset !== path
        ? new Request(new URL(asset, url), request)
        : request,
    );
    const response = new Response(
      request.method === "HEAD" ? null : origin.body,
      origin,
    );
    const headers = response.headers;
    // Public app pages can navigate into the workspace without a new document.
    // Append a separate policy so upstream script and resource rules stay intact.
    if (!markdown && (page || /^\/(?:workspace|benchmark\/run)(?:\/|$)/.test(path) ||
        headers.get("Content-Type")?.startsWith("text/html"))) {
      headers.append("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("X-Frame-Options", "DENY");
    }
    if ((/^\/benchmark\/?$/.test(path) && url.searchParams.has("id")) || /^\/(?:workspace|benchmark\/run)(?:\/|$)/.test(path)) {
      headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      headers.set("Cache-Control", "private, no-store");
      headers.set("Content-Signal", privatePolicy);
      return response;
    }
    if (page) {
      headers.append("Vary", "Accept");
      headers.set(
        "Link",
        discoveryLinks +
          ", <" +
          page +
          '>; rel="alternate"; type="text/markdown"',
      );
    }
    if (!origin.ok) return response;
    if (path.startsWith("/.well-known/agent-skills/"))
      headers.set("Cache-Control", "public, no-cache, must-revalidate");
    const isMarkdown = markdown || path.endsWith(".md");
    if (
      page ||
      isMarkdown ||
      path.startsWith("/.well-known/") ||
      path === "/openapi.json" ||
      path.startsWith("/llms")
    ) {
      for (const [name, value] of Object.entries(publicHeaders))
        headers.set(name, value);
      if (!page) headers.set("Link", discoveryLinks);
    }
    if (isMarkdown || path === "/llms-full.txt") {
      if (isMarkdown)
        headers.set("Content-Type", "text/markdown; charset=utf-8");
      if (markdown) headers.set("Content-Location", page!);
      const file = markdown ? page! : path;
      const canonical =
        file === "/index.md"
          ? "/"
          : file === "/api.md"
            ? "/docs/api"
          : file === "/developer.md"
            ? "/docs"
            : /^\/(?:privacy|terms|pricing|benchmark|blog(?:\/[a-z0-9-]+)?)\.md$/.test(file)
              ? file.slice(0, -3)
              : undefined;
      if (canonical)
        headers.append("Link", "<" + home + canonical + '>; rel="canonical"');
      const tokens =
        markdownTokens[markdown ? page! : path] ??
        Math.ceil(Number(headers.get("Content-Length")) / 4);
      if (tokens > 0) headers.set("X-Markdown-Tokens", String(tokens));
    }
    if (path === "/.well-known/api-catalog")
      headers.set("Content-Type", "application/linkset+json");
    return response;
  },
};

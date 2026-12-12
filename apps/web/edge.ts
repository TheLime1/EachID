interface Assets {
  fetch(request: Request): Promise<Response>;
}
const home = "https://eachid.dev";
const issuer = "https://api.eachid.dev";
const discoveryLinks = [
  '</.well-known/agent-skills/index.json>; rel="agent-skills"; type="application/json"',
  '</.well-known/agent-skills/eachid/SKILL.md>; rel="service-doc"; type="text/markdown"',
  '</.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"',
  '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
  '</openapi.json>; rel="service-desc"; type="application/json"',
  '</docs>; rel="service-doc"',
  '</.well-known/search>; rel="search"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</.well-known/ard.json>; rel="ard"',
].join(", ");
const searchHeaders = {
  "Accept-Query": "text/plain, application/json",
  "Access-Control-Allow-Origin": "*",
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
  return q ? Number(q.slice(2)) : 1;
}

async function search(request: Request, assets: Assets) {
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
  const pages = [
    ["EachID", "/index.md", "/"],
    ["Developer guide", "/developer.md", "/docs"],
    ["Authentication", "/auth.md", "/auth.md"],
  ];
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean),
    ),
  ].slice(0, 20);
  const matches = await Promise.all(
    pages.map(async ([title, path, link]) => {
      const response = await assets.fetch(new Request(new URL(path, url)));
      if (!response.ok) return [];
      const body = (await response.text()).replace(/^---[\s\S]*?---\s*/, "");
      return body
        .split(/\n(?=##? )/)
        .map((section) => {
          const content = section.toLowerCase();
          return {
            title,
            url: home + link,
            text: section.trim().slice(0, 1500),
            score: terms.reduce((n, t) => n + Number(content.includes(t)), 0),
          };
        })
        .filter((x) => (query ? x.score > 0 : x.text.length > 0));
    }),
  );
  const results = matches
    .flat()
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ score, ...item }) => item);
  const accept = request.headers.get("Accept") ?? "";
  return quality(accept, "text/markdown") >= quality(accept, "application/json")
    ? new Response(
        "# Search results for: " +
          JSON.stringify(query.replace(/[\r\n]/g, " ")) +
          "\n\n" +
          (results.map((r) => r.text + "\n\n" + r.url).join("\n\n") ||
            "No matching public documentation."),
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
  async fetch(request: Request, env: { ASSETS: Assets }) {
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/search") {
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
        const result = await search(request, env.ASSETS);
        return new Response(null, result);
      }
      if (["GET", "QUERY"].includes(request.method))
        return search(request, env.ASSETS);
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
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return Response.redirect(issuer + url.pathname, 302);
    if (url.pathname === "/.well-known/oauth-protected-resource")
      return Response.json(
        {
          resource: home,
          authorization_servers: [issuer],
          scopes_supported: ["agent:profile"],
          bearer_methods_supported: ["header"],
          resource_documentation: home + "/auth.md",
        },
        { headers: { "Access-Control-Allow-Origin": "*" } },
      );
    const page =
      url.pathname === "/"
        ? "/index.md"
        : /^\/docs\/?$/.test(url.pathname)
          ? "/developer.md"
          : undefined;
    const accept = request.headers.get("Accept") ?? "";
    const markdownQuality = quality(accept, "text/markdown");
    const markdown =
      page &&
      markdownQuality > 0 &&
      markdownQuality >= quality(accept, "text/html");
    const origin = await env.ASSETS.fetch(
      markdown ? new Request(new URL(page!, url), request) : request,
    );
    const response = new Response(origin.body, origin);
    if (page) {
      response.headers.append("Vary", "Accept");
      response.headers.set(
        "Link",
        discoveryLinks +
          ", <" +
          page +
          '>; rel="alternate"; type="text/markdown"',
      );
    }
    if (markdown || url.pathname.endsWith(".md"))
      response.headers.set("Content-Type", "text/markdown; charset=utf-8");
    if (url.pathname === "/.well-known/api-catalog")
      response.headers.set("Content-Type", "application/linkset+json");
    if (url.pathname.startsWith("/.well-known/"))
      response.headers.set("Access-Control-Allow-Origin", "*");
    return response;
  },
};

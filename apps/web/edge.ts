interface Assets {
  fetch(request: Request): Promise<Response>;
}
const home = "https://eachid.dev";
const issuer = "https://api.eachid.dev";
const discoveryLinks = [
  '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
  '</openapi.json>; rel="service-desc"; type="application/json"',
  '</docs>; rel="service-doc"',
  '</.well-known/search>; rel="search"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</.well-known/ard.json>; rel="ard"',
  '</index.md>; rel="alternate"; type="text/markdown"',
].join(", ");

function wantsMarkdown(accept: string) {
  function quality(type: string) {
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
  return (
    quality("text/markdown") > 0 &&
    quality("text/markdown") >= quality("text/html")
  );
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
      const payload = JSON.parse(new TextDecoder().decode(bytes));
      query = typeof payload?.query === "string" ? payload.query : "";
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
  return wantsMarkdown(request.headers.get("Accept") ?? "")
    ? new Response(
        results.map((r) => r.text + "\n\n" + r.url).join("\n\n") ||
          "No matching public documentation.",
        {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            Vary: "Accept",
          },
        },
      )
    : Response.json(
        { results },
        { headers: { "Access-Control-Allow-Origin": "*", Vary: "Accept" } },
      );
}
export default {
  async fetch(request: Request, env: { ASSETS: Assets }) {
    const url = new URL(request.url);
    if (
      url.pathname === "/.well-known/search" &&
      ["GET", "QUERY"].includes(request.method)
    )
      return search(request, env.ASSETS);
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: {
          Allow:
            url.pathname === "/.well-known/search"
              ? "GET, HEAD, QUERY"
              : "GET, HEAD",
        },
      });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return Response.redirect(issuer + url.pathname, 302);
    if (url.pathname === "/.well-known/oauth-protected-resource")
      return Response.redirect(
        issuer + url.pathname + "/v1/agent-profile",
        302,
      );
    const page =
      url.pathname === "/"
        ? "/index.md"
        : /^\/docs\/?$/.test(url.pathname)
          ? "/developer.md"
          : undefined;
    const markdown = page && wantsMarkdown(request.headers.get("Accept") ?? "");
    const origin = await env.ASSETS.fetch(
      markdown ? new Request(new URL(page!, url), request) : request,
    );
    const response = new Response(origin.body, origin);
    if (page) {
      response.headers.append("Vary", "Accept");
      response.headers.set("Link", discoveryLinks);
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

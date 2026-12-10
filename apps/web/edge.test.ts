import { expect, test } from "bun:test";
import worker from "./edge";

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
test("public search returns relevant documentation", async () => {
  const res = await worker.fetch(
    new Request("https://eachid.dev/.well-known/search?q=profile", {
      headers: { Accept: "application/json" },
    }),
    assets,
  );
  const data = (await res.json()) as { results: { text: string }[] };
  expect(data.results.length).toBeGreaterThan(0);
  expect(data.results[0].text).toContain("Register your profile.");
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

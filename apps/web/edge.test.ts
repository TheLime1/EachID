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
    new Request("https://eachid.dev/.well-known/search?q=profile"),
    assets,
  );
  const data = (await res.json()) as { results: { text: string }[] };
  expect(data.results.length).toBeGreaterThan(0);
  expect(data.results[0].text).toContain("Register your profile.");
});

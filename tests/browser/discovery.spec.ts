import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";

interface SearchTool {
  name: string;
  execute(input: { query: string }): Promise<unknown>;
}

test("published skill digest matches the downloadable artifact", async ({ request }) => {
  const index = await request.get("/.well-known/agent-skills/index.json");
  expect(index.ok()).toBe(true);
  const { skills } = await index.json();
  const skill = skills.find((item: { name: string }) => item.name === "eachid");
  const artifact = await request.get(skill.url);
  expect(artifact.ok()).toBe(true);
  expect(skill.digest).toBe("sha256:" + createHash("sha256").update(await artifact.body()).digest("hex"));
});

test("WebMCP registers public documentation search on page load", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(document, "modelContext", { value: {
      registerTool(tool: SearchTool) {
        Object.assign(window, { registeredSearch: tool });
        return Promise.resolve();
      },
    } });
  });
  const response = { results: [{ title: "Authentication", url: "https://eachid.dev/docs#authentication", text: "Sign in with Clerk." }] };
  await page.route("**/.well-known/search?*", async route => {
    expect(new URL(route.request().url()).searchParams.get("q")).toBe("sign in");
    expect(route.request().headers().accept).toBe("application/json");
    await route.fulfill({ json: response });
  });
  await page.goto("/");
  await page.waitForFunction(() => "registeredSearch" in window);
  const returned = await page.evaluate(() => {
    const tool = (window as Window & { registeredSearch: SearchTool }).registeredSearch;
    return tool.execute({ query: " sign in " });
  });
  expect(returned).toEqual(response);
});

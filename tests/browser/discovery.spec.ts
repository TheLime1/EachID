import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";

interface SearchTool {
  name: string;
  execute(input: { query: string }): Promise<unknown>;
}

test("published skill digest matches the downloadable artifact", async ({
  request,
}) => {
  const index = await request.get("/.well-known/agent-skills/index.json");
  expect(index.ok()).toBe(true);
  const { skills } = await index.json();
  const skill = skills.find((item: { name: string }) => item.name === "eachid");
  const artifact = await request.get(skill.url);
  expect(artifact.ok()).toBe(true);
  expect(skill.digest).toBe(
    "sha256:" +
      createHash("sha256")
        .update(await artifact.body())
        .digest("hex"),
  );
});

test("one copy action connects agents to the same server advertised by the skill", async ({
  page,
  request,
}) => {
  const skillPath = "/.well-known/agent-skills/eachid/SKILL.md";
  const skill = await (await request.get(skillPath)).text();
  const card = await (
    await request.get("/.well-known/mcp/server-card.json")
  ).json();
  expect(skill).toContain(card.transport.endpoint);
  expect(skill).toContain("--oauth-client-id https://chatgpt.com/oauth/codex/client.json");
  expect(skill).toContain("--oauth-resource " + card.transport.endpoint);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(page.locator('meta[name="agent:mcp"]')).toHaveAttribute(
    "content",
    card.transport.endpoint,
  );
  await page.getByRole("button", { name: "Copy agent setup" }).click();
  await expect(
    page.getByRole("button", { name: "Copy agent setup" }),
  ).toHaveText("Paste into your agent");
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain(card.transport.endpoint);
  expect(prompt).toContain(skillPath);
  await page.goto("/docs");
  await page.getByRole("button", { name: "Copy skill" }).click();
  await expect(page.getByText("Skill copied")).toBeVisible();
  expect(
    (await page.evaluate(() => navigator.clipboard.readText())).replaceAll(
      "\r\n",
      "\n",
    ),
  ).toBe(skill.replaceAll("\r\n", "\n"));
});

test("the setup prompt remains selectable when the clipboard is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/");
  await page.getByRole("button", { name: "Copy agent setup" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox")).toHaveValue(
    /https:\/\/api.eachid.dev\/mcp/,
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("WebMCP registers public documentation search on page load", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(document, "modelContext", {
      value: {
        registerTool(tool: SearchTool) {
          Object.assign(window, { registeredSearch: tool });
          return Promise.resolve();
        },
      },
    });
  });
  const response = {
    results: [
      {
        title: "Authentication",
        url: "https://eachid.dev/docs#authentication",
        text: "Sign in with Clerk.",
      },
    ],
  };
  await page.route("**/.well-known/search?*", async (route) => {
    expect(new URL(route.request().url()).searchParams.get("q")).toBe(
      "sign in",
    );
    expect(route.request().headers().accept).toBe("application/json");
    await route.fulfill({ json: response });
  });
  await page.goto("/");
  await page.waitForFunction(() => "registeredSearch" in window);
  const returned = await page.evaluate(() => {
    const tool = (window as Window & { registeredSearch: SearchTool })
      .registeredSearch;
    return tool.execute({ query: " sign in " });
  });
  expect(returned).toEqual(response);
});

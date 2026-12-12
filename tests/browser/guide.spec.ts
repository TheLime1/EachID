import { expect, test } from "@playwright/test";

test("harness examples copy one endpoint in the selected client format", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/docs#harness-setup");
  const picker = page.getByRole("tablist", { name: "Harness setup" });
  const marks = picker.locator("[data-integration]");
  await expect(marks).toHaveCount(10);
  const urls = await marks.evaluateAll((items) =>
    items.map((item) => getComputedStyle(item, "::before").maskImage),
  );
  for (const mask of new Set(urls)) {
    expect(mask).toContain("/images/integrations/");
    const asset = await page.request.get(mask.slice(5, -2));
    expect(asset.headers()["content-type"]).toContain("image/svg+xml");
  }
  const url = "https://api.eachid.dev/mcp";
  for (const label of ["Cursor", "OpenCode", "Pi", "Grok Build", "VS Code", "Sign in on connect", "Local stdio bridge"]) {
    await picker.getByRole("tab", { name: label, exact: true }).click();
    await expect(picker.getByRole("tab", { selected: true })).toHaveText(label);
    await page.getByRole("button", { name: "Copy " + label + " example" }).click();
    const example = await page.evaluate(() => navigator.clipboard.readText());
    expect(example).toContain(url);
    if (example.startsWith("{")) {
      const config = JSON.parse(example);
      const server = (config.mcpServers ?? config.mcp ?? config.servers).eachid;
      if (server.command) expect(server.args).toContain(url);
      else expect(server.url).toBe(url);
      if (label === "Sign in on connect")
        expect(server.headers["EachID-Require-Auth"]).toBe("true");
    } else expect(example).toContain("mcp add");
  }
  await picker.getByRole("tab", { name: /JetBrains/ }).click();
  await expect(page.locator('.code-hint [data-integration="PyCharm"]')).toBeVisible();
  await expect(page.locator("pre [data-integration]")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("guide navigation, Markdown and setup prompts stay in sync", async ({
  page,
  request,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs");
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole("button", { name: "Copy for AI" }).click();
  const source = await (await request.get("/developer.md")).text();
  expect((await clipboard()).replaceAll("\r\n", "\n")).toBe(
    source
      .slice(source.indexOf("# Developer guide"))
      .replaceAll("\r\n", "\n")
      .trim(),
  );
  await page.getByRole("tab", { name: "Codex" }).click();
  await page.getByRole("button", { name: "Copy Codex example" }).click();
  expect(await clipboard()).toContain("codex mcp add eachid");
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search the guide").fill("verify a domain");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#verify-a-domain$/);
  await expect(page.locator("#verify-a-domain")).toBeInViewport();
  const rail = page.getByRole("navigation", { name: "On this page" });
  await expect(rail.locator("[aria-current=location]")).toHaveText(
    "Verify a domain",
  );
  const input = page.getByLabel("Email domain (optional)");
  const copy = page.getByRole("button", { name: "Copy domain prompt" });
  await input.fill("https://mail.example.com/wrong");
  await expect(copy).toBeDisabled();
  await input.fill("Mail.Example.com");
  await copy.click();
  expect(await clipboard()).toMatch(
    /mail.example.com[\s\S]*prepare_domain[\s\S]*MX[\s\S]*verify_domain/,
  );
  await page.locator("#python").evaluate((el) => el.scrollIntoView());
  await expect(rail.locator("[aria-current=location]")).toHaveText("Python");
});

test("mobile outline and public playground work without credentials", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  let count = 0;
  await page.route("**/v1/domain-shop/search?*", async (route) => {
    count++;
    expect(route.request().headers().authorization).toBeUndefined();
    expect(route.request().url()).toBe(
      "https://api.eachid.dev/v1/domain-shop/search?q=demo.xyz",
    );
    await route.fulfill({ json: { checkoutAvailable: false, results: [] } });
  });
  await page.goto("/docs");
  await page.getByRole("button", { name: "Developer guide" }).click();
  const nav = page.getByRole("navigation", { name: "On this page" });
  await nav.getByRole("link", { name: "Playground" }).click();
  await expect(nav).toBeHidden();
  await expect(page.locator("#playground")).toBeInViewport();
  const field = page.getByLabel("Query parameter q");
  await field.fill("demo.xyz");
  expect(count).toBe(0);
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.locator(".playground")).toContainText(
    '"checkoutAvailable": false',
  );
  await field.fill("demo.xyz/extra");
  await expect(
    page.getByRole("button", { name: "Send request" }),
  ).toBeDisabled();
  await expect(page.locator(".playground")).not.toContainText(
    "checkoutAvailable",
  );
  expect(count).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
});

test("API reference links directly to operations with examples and Markdown", async ({
  page,
  request,
}) => {
  const spec = await (await request.get("/openapi.json")).json();
  const index = await (await request.get("/api.md")).text();
  for (const path of Object.keys(spec.paths)) {
    for (const method of Object.keys(spec.paths[path])) {
      if (method !== "parameters")
        expect(index).toContain(method.toUpperCase() + " " + path);
    }
  }
  await page.goto("/docs/api");
  await page
    .getByText("Request a DNS ownership challenge", { exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/#tag\/domains\/POST\/v1\/domains$/);
  await expect(
    page.getByText("Copy as Markdown", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator("body")).toContainText("mail.example.com");
  await expect(page.getByRole("button", { name: "Test Request" })).toHaveCount(
    0,
  );
  await page.getByRole("link", { name: "Playground" }).click();
  await expect(page.locator("#playground")).toBeInViewport();
});

import { expect, test } from "@playwright/test";
import { codexConfig, codexLogin } from "../public-docs";

test("harness examples copy one endpoint in the selected client format", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/docs#harness-setup");
  const picker = page.getByRole("tablist", { name: "Harness setup" });
  const marks = picker.locator("[data-integration]");
  await expect(marks).toHaveCount(10);
  await expect(page.getByRole("tab", { name: "Codex", exact: true }).locator("[data-integration]")).toHaveCount(1);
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
  await page.getByRole("button", { name: "Copy Codex example" }).click();
  expect((await clipboard()).replaceAll("\r\n", "\n")).toBe(codexConfig);
  await page.getByRole("button", { name: "Copy Codex login example" }).click();
  expect(await clipboard()).toBe(codexLogin);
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
  expect(await clipboard()).toContain("https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md");
  expect(await clipboard()).not.toContain("codex mcp login");
  expect(await clipboard()).toMatch(
    /mail.example.com[\s\S]*prepare_domain[\s\S]*MX[\s\S]*verify_domain/,
  );
  await page.locator("#python").evaluate((el) => el.scrollIntoView());
  await expect(rail.locator("[aria-current=location]")).toHaveText("Python");
});

test("account prompts cover creation, verification and existing accounts", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/docs#website-accounts");
  const picker = page.getByRole("tablist", { name: "Website accounts" });
  for (const [label, task] of [["Create", "create an account"], ["Resume", "finish my signup"], ["Sign in", "existing account"], ["Link", "link my work calendar"], ["Change password", "change my password"], ["Recover login", "recover my login"]]) {
    await picker.getByRole("tab", { name: label, exact: true }).click();
    await page.getByRole("button", { name: "Copy " + label + " example", exact: true }).click();
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    expect(prompt).toContain("EachID Accounts");
    expect(prompt).toContain(task);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("forwarding prompts use the assigned destination for all six providers", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/docs#forwarding");
  const select = page.getByRole("combobox", { name: "Forwarding provider" });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const providers = ["Gmail", "Outlook", "Hotmail", "Proton Mail", "Yahoo Mail", "iCloud Mail"];
  for (const name of providers) {
    await select.selectOption(name);
    const controls = page.locator(".guide-fields").filter({ has: select });
    await expect(controls.getByRole("button")).toHaveCount(1);
    await controls.getByRole("button", { name: "Copy forwarding prompt" }).click();
    const prompt = await clipboard();
    if (name === "Outlook" || name === "Hotmail") {
      expect(prompt).toContain("MailboxSettings.ReadWrite");
      expect(prompt).toContain("Only if Connect Outlook is unavailable");
      expect(prompt).toContain("Do not also enable manual forwarding");
      expect(prompt).toContain("https://outlook.live.com");
    } else {
      expect(prompt).not.toContain("Connect Outlook");
    }
    expect(prompt).toContain(name);
    expect(prompt).toContain("Use only my local browser");
    expect(prompt).toContain("ask me to open it and wait");
    expect(prompt).toContain("Never use EachID Cloud, request_browser_task or another remote browser");
    expect(prompt).toContain("get_forwarding_setup");
    expect(prompt).toContain(".forward@eachid.email");
    expect(prompt).not.toContain("lime1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});

test("mobile guide explains browser choice and copies a private connection check", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/docs");
  await expect(page.getByText("Playground")).toHaveCount(0);
  await expect(page.locator('a[href*="agent-card.json"], a[href*="server-card.json"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Copy Connection check example" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("list_identities with page 1");
  await page.getByRole("button", { name: /^On this page,/ }).click();
  const nav = page.getByRole("navigation", { name: "On this page" });
  await nav.getByRole("link", { name: "Local or Cloud" }).click();
  await expect(nav).toBeHidden();
  await expect(page.locator("#local-or-cloud")).toBeInViewport();
  await expect(page.locator("#local-or-cloud + div")).toContainText("default to Local");
  for (const label of ["Cloud signup", "Cloud sign-in"]) {
    await page.getByRole("tab", { name: label, exact: true }).click();
    await page.getByRole("button", { name: "Copy " + label + " example" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("private review link");
  }
  await page.getByRole("button", { name: "Copy Sign-in JSON example" }).click();
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))).toMatchObject({
    mode: "cloud", task: "signin", website: "https://example.com/login",
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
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
  await expect(page.getByRole("link", { name: "Playground" })).toHaveCount(0);
  await page.getByRole("link", { name: "Guide", exact: true }).click();
  await expect(page.locator("#developer-guide")).toBeVisible();
});

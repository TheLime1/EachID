import { test, expect } from "@playwright/test";

test("an inbox link preserves the selected inbox at the sign-in gate", async ({
  page,
}) => {
  const inbox = "d9ce8b44-40b5-4419-976a-3e176ee25c3f";
  await page.goto("/workspace?view=Messages&inbox=" + inbox);
  await expect(page.getByRole("link", { name: "EachID home" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to workspace" })).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("color-scheme", /dark/);
  await expect(page).toHaveURL(new RegExp("inbox=" + inbox));
});

test("public navigation avoids sign-in and the explicit sign-in link leads to Clerk", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(
    "EachID · AI Agent Inboxes, Custom Domains and MCP",
  );
  await expect(
    page.getByRole("banner").getByRole("link", { name: "EachID home" }),
  ).toHaveText("EachID");
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(2);
  await expect(page.locator('a[href="/workspace?view=Overview"]')).toHaveCount(2);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Platform" }).click();
  await expect(page.locator("#platform")).toBeInViewport();
  await nav.getByRole("link", { name: "Domains" }).click();
  await expect(page.locator("#domains")).toBeInViewport();
  await nav.getByRole("link", { name: "Docs" }).click();
  await expect(page.getByRole("link", {name: "Sign in to EachID"})).toHaveAttribute("href", "/workspace?view=Overview");
  await page.getByRole("contentinfo").getByRole("link", {name: "Dashboard"}).click();
  await expect(page).toHaveURL(/\/workspace\?view=Overview/);
  await expect(page.getByRole("button", {name: "Continue to workspace"})).toBeHidden();
  await expect(page.getByText("Atlas Studio")).toHaveCount(0);
});

test("public domain search and API reference work on mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /Agent domains/ }).click();
  await expect(page).toHaveURL(/#domains$/);
  const domain = page.getByLabel("Find a new domain");
  let searches = 0;
  await page.route("**/v1/domain-shop/search?*", async (route) => {
    searches++;
    const req = route.request();
    expect(req.headers().authorization).toBeUndefined();
    const query = new URL(req.url()).searchParams.get("q");
    if (query === "busy") return route.fulfill({ status: 429 });
    await route.fulfill({ json: {
      checkoutAvailable: false,
      results: query === "studio.xyz" ? [{domain:query, retailCents:423, renewalCents:784}] : [],
    } });
  });
  await domain.fill("Studio.XYZ");
  expect(searches).toBe(0);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByText("studio.xyz", { exact: true })).toBeVisible();
  await expect(page.getByText("$4.23 first year")).toBeVisible();
  await expect(page.getByText("Est. renewal $7.84/yr")).toBeVisible();
  await expect(page.getByText(/Registration is currently closed/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(2);
  await expect(page.locator('a[href="/workspace?view=Overview"]')).toHaveCount(2);
  await domain.fill("unavailable");
  await domain.press("Enter");
  await expect(page.getByText(/No matching offers/)).toBeVisible();
  await expect(page.getByText("$4.23 first year")).toHaveCount(0);
  await domain.fill("busy");
  await domain.press("Enter");
  await expect(page.getByText(/Too many searches/)).toBeVisible();
  await domain.fill("https://example.org/path");
  await expect(domain).toHaveAttribute("aria-invalid", "true");
  expect(searches).toBe(3);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Docs", exact: true }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await page.getByRole("link", { name: "Explore API reference" }).click();
  await expect(
    page.getByText("EachID workspace API", { exact: true }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("mobile pricing and domain information are public", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Pricing" })
    .click();
  await expect(page).toHaveTitle("Pricing and Domain Registration · EachID");
  await expect(
    page.getByRole("heading", { level: 1, name: "Pricing" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(2);
  await expect(page.locator('a[href="/workspace?view=Overview"]')).toHaveCount(2);
  await expect(page.getByText("Varies by domain")).toBeVisible();
  await expect(page.getByText("To be announced")).toBeVisible();
  await expect(page.getByRole("link", { name: "Read the setup guide" })).toHaveAttribute("href", "/docs");
  await page.getByText("Do I need to buy a domain?").click();
  await expect(page.getByText(/Every new agent needs/)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Every new agent needs/)).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.getByRole("link", { name: "Explore domains" }).click();
  await expect(page).toHaveURL(/\/#domains$/);
  await expect(page.locator("#domains")).toBeInViewport();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
});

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
  const title = "EachID · Email Inboxes and Secure Logins for AI Agents";
  await expect(page).toHaveTitle(title);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "Give each AI agent its own receive-only inbox. Agents can retrieve verification codes, complete signups, and save logins in an encrypted vault.",
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    "Give each AI agent its own inbox to receive verification codes, complete signups, and save logins in an encrypted vault.",
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://eachid.dev/images/blog/eachid.jpg",
  );
  await expect(
    page.getByRole("banner").getByRole("link", { name: "EachID home" }),
  ).toHaveText("EachID");
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(2);
  await expect(page.locator('a[href="/workspace?view=Overview"]')).toHaveCount(2);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link")).toHaveText(["Platform", "Pricing", "Docs"]);
  const headline = "An identity for each agent";
  await expect(page.getByRole("heading", { level: 1, name: headline, exact: true })).toHaveText(headline);
  await expect(page.locator(".hero-copy > p")).toHaveText("Inboxes and secure logins for AI agents");
  await nav.getByRole("link", { name: "Platform" }).click();
  await expect(page.locator("#platform")).toBeInViewport();
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Domains" })).toHaveCount(0);
  await page.getByRole("link", {name:/Agent domains/}).click();
  await expect(page.locator("#domains")).toBeInViewport();
  await nav.getByRole("link", { name: "Docs" }).click();
  await expect(page.getByRole("link", {name: "Sign in to EachID"})).toHaveAttribute("href", "/workspace?view=Overview");
  await page.getByRole("contentinfo").getByRole("link", {name: "Dashboard"}).click();
  await expect(page).toHaveURL(/\/workspace\?view=Overview/);
  await expect(page.getByRole("button", {name: "Continue to workspace"})).toBeHidden();
  await expect(page.getByText("Atlas Studio")).toHaveCount(0);
});

test("domain connection guide and API reference work on mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /Agent domains/ }).click();
  await expect(page).toHaveURL(/#domains$/);
  const domains = page.locator("#domains");
  await expect(domains.locator("input, form")).toHaveCount(0);
  await expect(domains.getByRole("listitem")).toHaveCount(3);
  await expect(domains.getByRole("link")).toHaveAttribute("href", "/docs#verify-a-domain");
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
  await expect(page).toHaveTitle("Workspace Pricing · EachID");
  await expect(
    page.getByRole("heading", { level: 1, name: "Pricing" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(2);
  await expect(page.locator('a[href="/workspace?view=Overview"]')).toHaveCount(2);
  await expect(page.getByText("Free forever", { exact: true })).toBeVisible();
  await expect(page.getByText("Encrypted Vault", {exact: true})).toHaveCount(2);
  const captcha = page.getByRole("listitem").filter({ hasText: "Auto reCAPTCHA solving" });
  await expect(captcha).toBeVisible();
  await expect(captcha).toHaveText("Auto reCAPTCHA solving");
  await expect(captcha.locator("details, button")).toHaveCount(0);
  await expect(page.locator(".rate").last()).toHaveText("$9 / month");
  await expect(page.getByRole("link", {name: "Get Cloud"})).toHaveAttribute("href", "/workspace?view=Billing");
  await expect(page.getByRole("table")).toContainText("AgentMail");
  await expect(page.getByRole("table")).toContainText("Mails.ai");
  const browser = page.getByRole("row", { name: /Built-in browser for account creation/ });
  const solving = page.getByRole("row", { name: /Auto reCAPTCHA solving/ });
  for (const row of [browser, solving]) {
    await expect(row.getByRole("cell").first().getByRole("img", { name: "Included" })).toBeVisible();
    await expect(row.getByRole("cell").last()).toHaveText("Not listed");
  }
  await expect(browser.getByRole("cell").nth(1)).toHaveText("Separate browser");
  await expect(solving.getByRole("cell").first()).toContainText("approved test sites");
  await expect(page.getByRole("link", { name: "Sente" })).toHaveAttribute("href", "https://sente.run/");
  if (process.env.EACHID_UI_PREVIEWS) {
    for (const width of [360, 1280]) {
      await page.setViewportSize({width, height:780});
      await page.locator(".plan-compare").screenshot({path: process.env.EACHID_UI_PREVIEWS + "/pricing-" + width + ".png"});
    }
    await page.setViewportSize({width:360,height:780});
  }
  await expect(page.getByText("Coming soon")).toHaveCount(0);
  await expect(page.getByText("One managed browser per user")).toBeVisible();
  await expect(page.getByText(/managed concurrent|both plans support parallel/i)).toHaveCount(0);
  await page.getByText("What happens if I request another Cloud task?").click();
  await expect(page.getByText(/Approved tasks wait in order/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Set up your agent" })).toHaveAttribute("href", "/docs#website-accounts");
  await page.getByText("Do I need my own domain?").click();
  await expect(page.getByText(/lime1.gaming@eachid\.email/)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/lime1.gaming@eachid\.email/)).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.getByRole("link", { name: "Explore the benchmark" }).click();
  await expect(page).toHaveURL(/\/benchmark$/);
  await expect(page.getByRole("heading",{level:1})).toContainText("Benchmark");
  await expect(page.getByRole("button",{name:"Create account"})).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await expect(page.getByRole("navigation",{name:"Footer navigation"}).getByRole("link",{name:"Domains"})).toHaveCount(0);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
});

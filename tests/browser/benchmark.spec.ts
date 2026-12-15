import { test, expect } from "@playwright/test";
test("benchmark has accessible public content and private exercise pages", async ({
  page,
  request,
}) => {
  const xml = await (await request.get("/sitemap.xml")).text();
  expect(xml).toContain("https://eachid.dev/benchmark</loc>");
  expect(xml).not.toContain("/benchmark/run");
  await page.goto("/benchmark");
  const chart = page.locator(".bm-results");
  await expect(chart.locator(".bm-column")).toHaveCount(10);
  await expect(chart.locator(".bm-strip [data-ready=true]")).toHaveCount(29);
  await expect(chart.locator(".bm-metric").first()).toContainText("28.31");
  await chart.getByRole("button", { name: "Steps" }).click();
  await expect(chart.locator(".bm-column")).toHaveCount(4);
  await chart.getByRole("button", { name: "Runs" }).click();
  await chart.locator("summary").click();
  await expect(chart.locator("table").first().locator("tbody tr")).toHaveCount(10);
  await expect(chart).not.toContainText(/\$|provider costs|proxy costs/);
  await chart.locator("summary").click();
  await expect(page.getByRole("button", {name: "Run manually"})).toBeVisible();
  await expect(page.locator(".bm-method")).toContainText("credits each run used");
  await expect(page.locator(".bm-method")).not.toContainText(/\$|provider costs|proxy costs/);
  await expect(
    page.getByRole("button", { name: "Copy agent prompt" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create account" }),
  ).toBeDisabled();
  await expect(page.getByLabel("Email", { exact: true })).toBeDisabled();
  if (process.env.EACHID_UI_PREVIEWS)
    await page.screenshot({
      path: process.env.EACHID_UI_PREVIEWS + "/benchmark.png",
    });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("form", { name: "Practice form" }).getByRole("button"),
  ).toBeDisabled();
  for (const width of [320, 390, 852, 980, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    expect(
      await page
        .locator(".site-header")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
  await page.goto("/benchmark/run");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  await expect(page.getByText(/Open an exercise/)).toBeVisible();
});
test("private test forms use scoped mock grants without authenticating a cloud browser to Clerk", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  let phase = "signup";
  await page.setViewportSize({ width: 360, height: 780 });
  const email = "example@testing.invalid";
  await page.route("**/v1/exercise/**", async (route) => {
    const req = route.request();
    expect(req.headers().authorization).toBe(
      "Bearer fixture-" + (phase === "signin" ? "second" : "first"),
    );
    expect(req.postDataJSON().phase).toBe(phase);
    phase = (
      {
        signup: "verify",
        verify: "logout",
        logout: "signin",
        signin: "complete",
      } as Record<string, string>
    )[phase];
    await route.fulfill({ json: { phase } });
  });
  await page.addInitScript(
    ({ id, email }) => {
      if (location.pathname === "/benchmark") {
        const second = location.hash === "#second";
        sessionStorage.setItem(
          "exercise:" + id,
          JSON.stringify({
            email,
            grant: second ? "fixture-second" : "fixture-first",
            phase: second ? "signin" : "signup",
          }),
        );
      }
    },
    { id, email },
  );
  const run = "/benchmark?id=" + id;
  await page.goto(run);
  await expect(page.locator(".bm-results")).toHaveCount(0);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill("fictional-form-test");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Verification code").fill("001234");
  await page.getByRole("button", { name: "Verify email" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto("/benchmark");
  await page.goto(run + "#second");
  await expect(page.getByLabel("Password")).toHaveValue("");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill("fictional-form-test");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Login complete" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
});

import { expect, test } from "@playwright/test";

test("browser error reports exclude private messages and URLs", async ({ page }) => {
  const dsn = process.env.VITE_SENTRY_DSN;
  test.skip(!dsn, "Monitoring is disabled for this build");
  const endpoint = new URL(dsn!).origin;
  const reports: string[] = [];
  await page.route(endpoint + "/**", async route => {
    const request = route.request();
    if (request.method() === "POST") reports.push(request.postData() ?? "");
    await route.fulfill({ json: {}, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("**/assets/monitoring-check.js?*", route => route.fulfill({
    contentType: "text/javascript",
    body: 'throw new TypeError("private-message")',
  }));
  await page.goto("/?token=private-page-value");
  await page.addScriptTag({ url: "/assets/monitoring-check.js?key=private-frame-value" });
  await expect.poll(() => reports.join("")).toContain("monitoring-check.js");
  const body = reports.join("");
  expect(body).toContain("Unhandled browser error");
  expect(body).not.toMatch(/private-|breadcrumbs|"request":|"user":/);
});

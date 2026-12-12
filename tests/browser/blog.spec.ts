import { test, expect } from "@playwright/test";

test("articles and structured data are readable without JavaScript", async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const feed = await (await request.get("/rss.xml")).text();
  expect(sitemap).not.toContain("/workspace");
  await page.goto("/blog");
  const paths = await page
    .locator("main a.story")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(new Set(paths).size).toBeGreaterThanOrEqual(8);
  expect(paths.length).toBe(new Set(paths).size);
  for (const path of paths) {
    const url = "https://eachid.dev" + path;
    expect(sitemap).toContain("<loc>" + url + "</loc>");
    expect(feed).toContain("<link>" + url + "</link>");
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      url,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      url,
    );
    const title = await page.locator("h1").innerText();
    const data = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).map((s) => JSON.parse(s));
    expect(data).toContainEqual(
      expect.objectContaining({ "@type": "BlogPosting", headline: title, url }),
    );
    expect(data).toContainEqual(
      expect.objectContaining({ "@type": "BreadcrumbList" }),
    );
    const markdown = await (await request.get(path + ".md")).text();
    expect(markdown).toContain("# " + title);
    const headings = await page
      .locator(".prose section[id^=section] h2")
      .allInnerTexts();
    expect(headings.length).toBeGreaterThanOrEqual(3);
    for (const heading of headings) expect(markdown).toContain("## " + heading);
    const related = await page
      .locator(".related a")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    for (const href of related) expect(paths).toContain(href);
  }
  await context.close();
});

test("mobile readers can filter and open comparisons", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/blog");
  await page.getByRole("button", { name: "Comparisons" }).click();
  await expect(page.locator("a.story")).toHaveCount(4);
  await page.getByRole("link", { name: /EachID vs AgentMail/ }).click();
  await expect(page.locator("h1")).toContainText("EachID vs AgentMail");
  // The client-side navigation can render the heading before the article stylesheet loads.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(page.locator("table")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Markdown", exact: true }),
  ).toHaveAttribute("href", "/blog/eachid-vs-agentmail.md");
});

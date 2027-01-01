import { expect, test } from "@playwright/test";

const repository = "https://github.com/TheLime1/EachID";
const staleTerms =
  /\$9 USD|200 credits|renews automatically|Open Billing|monthly reset|Cancel any paid renewal|Failed and cancelled tasks do not use credits/;
const stalePrivacy = /match a paid subscription|subscription payments/;

test("landing page links to the open-source repository on desktop and mobile", async ({
  page,
  request,
}) => {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const link = page.getByRole("link", {
      name: "Free & open source on GitHub",
      exact: true,
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", repository);
    await expect(
      page.getByRole("link", { name: "Verified websites", exact: true }),
    ).toBeVisible();
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }
  const markdown = await request.get("/index.md");
  expect(markdown.ok()).toBe(true);
  expect(await markdown.text()).toContain(
    "[Free & open source on GitHub](" + repository + ")",
  );
});

test("Terms and Privacy describe the subscription-free model in HTML and Markdown", async ({
  page,
  request,
}) => {
  await page.goto("/terms");
  const terms = page.locator("main");
  await expect(
    terms.getByRole("heading", { name: "Free access and third-party costs" }),
  ).toBeVisible();
  await expect(terms).toContainText("EachID is free and open source");
  await expect(terms).toContainText("does not charge a subscription fee");
  await expect(terms).toContainText("Browser Use bills the key holder directly");
  await expect(terms).toContainText("even when a task fails or is cancelled");
  await expect(terms).not.toContainText(staleTerms);
  const termsMarkdown = await request.get("/terms.md");
  expect(termsMarkdown.ok()).toBe(true);
  const termsText = await termsMarkdown.text();
  expect(termsText).toContain("EachID is free and open source");
  expect(termsText).toContain("Browser Use bills the key holder directly");
  expect(termsText).not.toMatch(staleTerms);

  await page.goto("/privacy");
  const privacy = page.locator("main");
  await expect(privacy).toContainText("EachID encrypts it in storage");
  await expect(privacy).toContainText("Browser Use processes and bills its own browser and proxy usage");
  await expect(privacy).toContainText("any existing billing records");
  await expect(privacy).not.toContainText(stalePrivacy);
  const privacyMarkdown = await request.get("/privacy.md");
  expect(privacyMarkdown.ok()).toBe(true);
  const privacyText = await privacyMarkdown.text();
  expect(privacyText).toContain("EachID encrypts it in storage");
  expect(privacyText).toContain("Browser Use processes and bills its own browser and proxy usage");
  expect(privacyText).toContain("any existing billing records");
  expect(privacyText).not.toMatch(stalePrivacy);
});

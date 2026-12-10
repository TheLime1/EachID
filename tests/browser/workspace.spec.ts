import { test, expect } from "@playwright/test";
test("explore a fixture identity and its inbox record", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("EachID · Agent identity infrastructure");
  await expect(page.getByRole("banner").getByRole("link", { name: "EachID home" })).toHaveText("EachID");
  await page.getByRole("link", { name: "Explore workspace" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.getByRole("link", { name: "Inboxes", exact: true }).click();
  await page.getByRole("textbox", { name: "Search Inboxes" }).fill("research");
  const records = page.locator(".data-list button");
  await expect(records).toHaveCount(1);
  await records.click();
  await expect(page.getByLabel("Record details")).toContainText(
    "sample workspace",
  );
});
test("domain deep link and developer reference work on mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /Owned domains/ }).click();
  await expect(
    page.getByRole("heading", { name: "Domains", exact: true }),
  ).toBeVisible();
  await page.goto("/docs");
  await page.getByRole("button", { name: "Explore API reference" }).click();
  await expect(
    page.getByText("EachID fixture API", { exact: true }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

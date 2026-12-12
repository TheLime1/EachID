import { test, expect } from "@playwright/test";

test("an inbox link preserves the selected inbox at the sign-in gate", async ({ page }) => {
  const inbox = "d9ce8b44-40b5-4419-976a-3e176ee25c3f";
  await page.goto("/workspace?view=Messages&inbox=" + inbox);
  await expect(page.getByRole("button", { name: "Continue to workspace" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp("inbox=" + inbox));
});

test("workspace navigation leads to Clerk access", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("EachID · AI Agent Inboxes, Custom Domains and MCP");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "EachID home" }),
  ).toHaveText("EachID");
  await page.getByRole("link", { name: "Explore workspace" }).click();
  await expect(page).toHaveURL(/workspace\?view=Overview/);
  await expect(
    page.getByRole("heading", { name: "Workspace access" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue to workspace" }),
  ).toBeVisible();
  await expect(page.getByText("Atlas Studio")).toHaveCount(0);
});

test("domain deep link and workspace API reference work on mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: /Owned domains/ }).click();
  await expect(page).toHaveURL(/view=Domains/);
  await expect(
    page.getByRole("heading", { name: "Workspace access" }),
  ).toBeVisible();
  await page.goto("/docs");
  await page.getByRole("button", { name: "Explore API reference" }).click();
  await expect(
    page.getByText("EachID workspace API", { exact: true }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("pricing is reachable on mobile and preserves the domain workspace link", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveTitle("Pricing and Domain Registration · EachID");
  await expect(page.getByRole("heading", { level: 1, name: "Pricing" })).toBeVisible();
  await expect(page.getByText("Pricing to be announced")).toBeVisible();
  await page.getByRole("link", { name: "Explore domains" }).click();
  await expect(page).toHaveURL(/workspace\?view=Domains/);
  await expect(page.getByRole("heading", { name: "Workspace access" })).toBeVisible();
});

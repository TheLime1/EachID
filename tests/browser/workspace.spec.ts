import { test, expect } from "@playwright/test";

test("an inbox link preserves the selected inbox at the sign-in gate", async ({ page }) => {
  const inbox = "d9ce8b44-40b5-4419-976a-3e176ee25c3f";
  await page.goto("/workspace?view=Messages&inbox=" + inbox);
  await expect(page.getByRole("button", { name: "Continue to workspace" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp("inbox=" + inbox));
});

test("workspace navigation leads to Clerk access", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("EachID · Agent identity infrastructure");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "EachID home" }),
  ).toHaveText("EachID");
  await page.getByRole("link", { name: "Explore workspace" }).click();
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

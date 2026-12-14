import { expect, test } from "@playwright/test";

test("the signup demo stays local and offers seven examples on mobile", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/v1/"))
      writes.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#platform");
  const demo = page.getByRole("region", { name: "Account setup demo" });
  const prompt = demo.getByLabel("Example signup prompt");
  await expect(demo.getByRole("status")).toContainText("Steam login saved");
  const picker = demo.getByRole("button", { name: /Choose demo model/ });
  await expect(picker).toHaveAccessibleName(/Codex with GPT-6\.3 Astra/);
  await picker.click();
  await page.getByRole("menuitemradio", { name: /ChatGPT/ }).click();
  await expect(picker).toHaveAccessibleName(/ChatGPT with GPT-6\.3 Astra/);
  await picker.click();
  await page.getByRole("menuitemradio", { name: /Claude Code/ }).click();
  await expect(demo.locator(".demo-source")).toContainText("Claude Code");
  const targets = demo.getByRole("group", {
    name: "Choose an example platform",
  });
  await expect(targets.getByRole("button")).toHaveCount(7);
  for (const name of [
    "GitHub",
    "Discord",
    "Reddit",
    "Steam",
    "X",
    "Facebook",
    "Notion",
  ]) {
    const button = targets.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(demo.getByRole("status")).toContainText(name + " login saved");
    await expect(prompt).toHaveValue(new RegExp(name + " account"));
    expect(
      await button.locator("img").evaluate((img) => img.naturalWidth),
    ).toBeGreaterThan(0);
  }
  await prompt.fill("Try another account");
  await prompt.press("Enter");
  await expect(demo.getByRole("alert")).toBeVisible();
  await prompt.fill("Make me a Steam account");
  await prompt.press("Enter");
  await expect(demo.getByRole("status")).toContainText("Steam login saved");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  expect(writes).toEqual([]);
});

test("signup playback can pause, resume and replay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#platform");
  const demo = page.getByRole("region", { name: "Account setup demo" });
  await demo.getByRole("button", { name: "Pause demo" }).click();
  await expect(demo).toHaveAttribute("data-playing", "false");
  await demo.getByRole("button", { name: "Play demo", exact: true }).click();
  await expect(demo).toHaveAttribute("data-playing", "true");
  await demo.getByRole("button", { name: "GitHub" }).click();
  await demo.getByRole("button", { name: "Run signup demo" }).click();
  await expect(demo.getByRole("status")).toContainText("Mailbox selected");
  await demo.getByRole("button", { name: "Replay demo" }).click();
  await expect(demo).toHaveAttribute("data-started", "false");
});

test("the saved login stays visible while the connection and scan keep running", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#platform");
  const demo = page.getByRole("region", { name: "Account setup demo" });
  await expect(demo).toHaveAttribute("data-playing", "true");
  const beams = demo.locator(".demo-pulse");
  await expect(beams).toHaveCount(2);
  await expect(beams.first()).toHaveCSS("animation-play-state", "running");
  await expect(demo.getByRole("status")).toContainText("Steam login saved", { timeout: 18000 });
  for (const beam of await beams.all()) {
    await expect(beam).toHaveCSS("animation-name", "demo-beam");
    await expect(beam).toHaveCSS("animation-play-state", "running");
  }
  await expect(demo.locator(".demo-arch")).toHaveCSS("animation-name", "demo-scan", { pseudo: "after" });
  await demo.getByRole("button", { name: "Pause demo" }).click();
  await expect(beams.first()).toHaveCSS("animation-play-state", "paused");
  await demo.getByRole("button", { name: "Play demo", exact: true }).click();
  await expect(beams.first()).toHaveCSS("animation-play-state", "running");
  await expect(demo.getByRole("status")).toContainText("Steam login saved");
});

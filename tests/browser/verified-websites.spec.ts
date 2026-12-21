import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { baseURL } from "../fixtures/origin";

const sites = [
  { domain: "wavedash.com", verifiedBy: "admin" },
  { domain: "example.org", verifiedBy: "community" },
];

async function publicSites(page: Page) {
  await page.route("https://icons.duckduckgo.com/**", route => route.abort());
  await page.route("**/v1/verified-websites**", route => {
    expect(route.request().headers().authorization).toBeUndefined();
    const q = new URL(route.request().url()).searchParams.get("q") || "";
    const items = sites.filter(s => s.domain.includes(q));
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { items, page: 1, size: 10, total: items.length },
    });
  });
}

async function openDirectory(page: Page) {
  const trigger = page.getByRole("link", { name: "Verified websites", exact: true });
  await trigger.click();
  await expect(page.getByRole("heading", { level: 1, name: "Verified websites" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const board = page.getByRole("region", { name: "Website directory" });
  await expect(board.getByText("Verified by admin")).toBeVisible();
  await expect(board.getByText("Verified by community")).toBeVisible();
  const search = board.getByRole("searchbox");
  await search.fill("WAVE");
  await expect(board.getByText("wavedash.com", { exact: true })).toBeVisible();
  await expect(board.getByText("example.org")).toHaveCount(0);
  await search.fill("missing");
  await expect(board.getByText("No matching websites.")).toBeVisible();
  await search.clear();
  await expect(board.getByText("example.org")).toBeVisible();
  return board;
}

test("landing page has a searchable read-only directory with two types of verification", async ({ page }) => {
  await publicSites(page);
  await page.goto("/");
  const board = await openDirectory(page);
  await expect(board.getByText("Website requests")).toHaveCount(0);
  if (process.env.EACHID_UI_PREVIEWS) await page.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/directory.png" });
  await expect(page).toHaveURL(/\/docs\/verified-websites\/?$/);
  await page.goto("/docs");
  await page.getByRole("link", {name: "Verified websites", exact: true}).click();
  await expect(page).toHaveURL(/\/docs\/verified-websites\/?$/);
  await expect(page.getByText("Verified by admin")).toBeVisible();
});

test("dashboard requests normalize domains and upvote an existing row only once on mobile", async ({ page }) => {
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], { maxBuffer: 8 * 1024 * 1024 });
  await page.setViewportSize({ width: 375, height: 760 });
  await page.route(baseURL + "/workspace**", route => route.fulfill({ contentType: "text/html",
    body: '<!doctype html><div id="root"></div><script type="module" src="/directory-fixture.js"></script>' }));
  await page.route("**/directory-fixture.js", route => route.fulfill({ contentType: "text/javascript", body: bundle }));
  await page.route("**/v1/**", route => route.fulfill({ json: { items: [], total: 0, prefix: "fixture" } }));
  await publicSites(page);
  const posted: string[] = [];
  await page.route("**/v1/website-votes**", route => {
    const req = route.request();
    expect(req.headers().authorization).toBe("Bearer fixture");
    if (req.method() === "POST") posted.push(req.postDataJSON().domain);
    const item = { domain: "example.com", votes: 12 + posted.length, voted: posted.length > 0 };
    return route.fulfill({ json: req.method() === "POST" ? item : { items: [item], page: 1, size: 10, total: 1 } });
  });
  await page.goto("/workspace?view=Messages");
  for (const file of readdirSync("apps/web/dist/client/assets").filter(n => /^(styles|workspace|verified-websites)-.+\.css$/.test(n)))
    await page.addStyleTag({ path: "apps/web/dist/client/assets/" + file });
  const board = await openDirectory(page);
  await expect(page).toHaveURL(/view=Websites/);
  await board.getByRole("tab", { name: "Website requests" }).click();
  const input = board.getByRole("textbox", { name: "Website domain" });
  await input.fill("name@example.com");
  await input.press("Enter");
  await expect(board.getByRole("alert")).toBeVisible();
  expect(posted).toEqual([]);
  await input.fill("WWW.Example.COM");
  await expect(board.getByRole("button", { name: "Upvote example.com" })).toHaveText("12");
  await input.press("Enter");
  const vote = board.getByRole("button", { name: "Upvoted example.com" });
  await expect(vote).toBeDisabled();
  await expect(vote).toHaveText("13");
  await input.press("Enter");
  await expect(board.getByText(/already upvoted/i)).toBeVisible();
  expect(posted).toEqual(["example.com"]);
  expect(await board.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.EACHID_UI_PREVIEWS) await page.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/votes.png" });
});

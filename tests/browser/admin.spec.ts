import { baseURL as origin } from "../fixtures/origin";
import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

let bundle: Buffer;
test.beforeAll(() => {
  bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
});

async function workspace(page: Page, owner?: boolean) {
  await page.clock.setFixedTime(new Date("2026-12-15T00:00:00Z"));
  const reports: Record<string, string>[] = [];
  const spend = {
    model: 0.25,
    browser: 1.25,
    proxy: 0.05,
    tasks: 3,
    pending: 1,
  };
  let denied = false;
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const json = (data: unknown) => route.fulfill({ json: data });
    switch (url.pathname) {
      case "/workspace":
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>',
        });
      case "/fixture.js":
        return route.fulfill({ contentType: "text/javascript", body: bundle });
      case "/v1/inbox-prefix":
        return json({ prefix: "demo", owner });
      case "/v1/messages":
        return json({ items: [], total: 0 });
      case "/v1/browser/notifications":
        return json({ items: [] });
      case "/v1/browser/usage":
        return json({
          plan: "active",
          from: "2026-12-01T00:00:00Z",
          until: "2027-01-01T00:00:00Z",
          creditsIncluded: 200,
          creditsUsed: 5,
          creditsRemaining: 195,
          started: 3,
          succeeded: 2,
          failed: 1,
          cancelled: 0,
          pending: false,
          daily: [{ date: "2026-12-02", credits: 5 }],
        });
      case "/v1/admin/report": {
        const query = Object.fromEntries(url.searchParams);
        reports.push(query);
        expect(request.method()).toBe("GET");
        expect(request.headers().authorization).toBe("Bearer fixture");
        if (!owner || denied)
          return route.fulfill({
            status: 404,
            json: { error: "private detail" },
          });
        if (query.view === "money")
          return json({
            ...spend,
            users: 2,
            linked: 1,
            paying: query.month ? 1 : null,
          });
        const first = query.page === "1";
        return json({
          total: 2,
          size: 1,
          page: Number(query.page),
          items: [
            {
              ...spend,
              user: first ? "user_owner" : "user_other",
              email: first ? "owner@example.test" : null,
              owner: first,
              plan: first ? "Paid" : "Unlinked",
            },
          ],
        });
      }
      default:
        return route.abort();
    }
  });
  return {
    reports,
    deny() {
      denied = true;
    },
    admin: page.getByRole("button", { name: "Admin", exact:true }),
    main: page.getByRole("main"),
  };
}

test("owner sees Accounts and Money reports, month filters and paginated totals", async ({
  page,
}) => {
  const { reports, admin, main } = await workspace(page, true);
  await page.goto("/workspace?view=Billing");
  for (const name of readdirSync("apps/web/dist/client/assets").filter(n => /^(styles|workspace|browser|collections)-.+\.css$/.test(n)))
    await page.addStyleTag({path: "apps/web/dist/client/assets/" + name});
  await expect(admin).toHaveAttribute("aria-expanded","false");
  expect(reports).toEqual([]);
  await admin.click();
  await expect(admin).toHaveAttribute("aria-expanded","true");
  await page.getByRole("link",{name:"Accounts",exact:true}).click();
  await expect(
    main.getByRole("heading", { name: "Personal accounts" }),
  ).toBeVisible();
  const user = main.getByRole("article");
  await expect(user).toContainText("owner@example.test · Owner");
  await expect(user).toContainText("Paid · 3 tasks · 1 pending");
  await expect(user).toContainText("Browser $1.25 · Proxy $0.05 · Model $0.25");
  await expect(user).toContainText("$1.55");
  if(process.env.EACHID_UI_PREVIEWS) await page.screenshot({path:process.env.EACHID_UI_PREVIEWS+"/admin.png"});
  expect(reports.at(-1)).toEqual({
    view: "users",
    page: "1",
    month: "2026-12",
  });
  await main.getByRole("button", { name: "Next" }).click();
  await expect(user).toContainText("user_other");
  await expect(main.getByRole("button", { name: "Next" })).toBeDisabled();
  expect(reports.at(-1)?.page).toBe("2");
  await main.getByLabel("Reporting month").fill("2026-11");
  await expect(user).toContainText("owner@example.test");
  expect(reports.at(-1)).toEqual({
    view: "users",
    page: "1",
    month: "2026-11",
  });
  await page.getByRole("link", { name: "Money" }).click();
  await expect(
    main.getByRole("heading", { name: "Cloud spending" }),
  ).toBeVisible();
  const metric = (label: string) =>
    main.locator(".history-line").filter({ hasText: label });
  await expect(metric("Total recorded cost")).toContainText("$1.55");
  await expect(metric("Paying subscribers")).toContainText("1");
  await expect(metric("Pending reconciliation")).toContainText("1");
  expect(reports.at(-1)).toEqual({
    view: "money",
    page: "1",
    month: "2026-11",
  });
  await main.getByRole("button", { name: "All time" }).click();
  await expect(metric("Paying subscribers")).toContainText("Unavailable");
  expect(reports.at(-1)).toEqual({ view: "money", page: "1" });
  await page.getByRole("link", { name: "Accounts", exact:true }).click();
  await expect(user).toContainText("owner@example.test");
  expect(reports.at(-1)).toEqual({ view: "users", page: "1" });
});

for (const owner of [false, undefined]) {
  test(
    "admin stays hidden and billing links work without ownership (" +
      String(owner) +
      ")",
    async ({ page }) => {
      const { reports, admin, main } = await workspace(page, owner);
      await page.goto("/workspace?view=Admin&tab=Money");
      await expect(main).toContainText("Access unavailable.");
      await expect(admin).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Accounts", exact:true })).toHaveCount(0);
      const bar = page.getByRole("banner");
      for (const view of ["Billing", "Usage"]) {
        const link = bar.getByRole("link", { name: view, exact: true });
        await expect(link).toHaveAttribute("href", "/workspace?view=" + view);
        await link.click();
        await expect(
          main.getByRole("heading", { name: view, exact: true }),
        ).toBeVisible();
        await expect(
          main.getByRole("heading", { name: "Overview" }),
        ).toHaveCount(0);
        await expect(main).toContainText(
          view === "Billing" ? "Cloud · Active" : "195 credits left",
        );
        await expect(admin).toHaveCount(0);
      }
      expect(reports).toEqual([]);
    },
  );
}

test("admin API denial clears the previous report without exposing response text", async ({
  page,
}) => {
  const { deny, main, reports } = await workspace(page, true);
  await page.goto("/workspace?view=Admin");
  await expect(main).toContainText("owner@example.test");
  deny();
  await page.getByRole("link", { name: "Money" }).click();
  await expect(main.getByRole("alert")).toContainText(
    "Couldn’t load this report.",
  );
  await expect(main).not.toContainText("owner@example.test");
  await expect(main).not.toContainText("private detail");
  expect(reports.map((report) => report.view)).toEqual(["users", "money"]);
});

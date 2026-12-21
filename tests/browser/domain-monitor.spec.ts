import { baseURL as origin } from "../fixtures/origin";
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test.use({ launchOptions: { executablePath: process.env.CHROMIUM_PATH } });

test("Domains shows scheduled checks and confirms verified disconnection by exact name", async ({ page }) => {
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const now = new Date().toISOString();
  const names = ["pending.example.test", "active.example.test"];
  const domains = names.map((name, i) => ({
    name, id: "test" + i, mailboxCount: i,
    nextCheckAt: now, verifiedAt: i ? now : null, routingVerifiedAt: i ? now : null,
  }));
  const requests: unknown[] = [];
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (path === "/workspace") return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>',
    });
    if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (path === "/v1/inbox-prefix") return route.fulfill({ json: { prefix: null } });
    if (path === "/v1/domains") return route.fulfill({ json: domains });
    if (path === "/v1/domains/test0/setup") return route.fulfill({ json: {
      provider: { name: "DNS provider" }, record: { name: "_eachid.pending.example.test", value: "test" },
      routing: { records: [], currentMx: [], status: "pending" },
    } });
    if (path === "/v1/messages" || path === "/v1/identities")
      return route.fulfill({ json: { items: [], total: 0 } });
    const index = domains.findIndex(d => path === "/v1/domains/" + d.id);
    if (index >= 0 && req.method() === "DELETE") {
      requests.push(req.postData() ? req.postDataJSON() : null);
      domains.splice(index, 1);
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto(origin + "/workspace?view=Domains");
  await expect(page.getByText(/Next DNS check/)).toHaveCount(2);
  await page.getByRole("button", { name: "Disconnect active.example.test" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("recovery emails will stop");
  const submit = dialog.getByRole("button", { name: "Disconnect domain" });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("textbox").fill(names[0]);
  await expect(submit).toBeDisabled();
  await dialog.getByRole("textbox").fill(names[1]);
  await submit.click();
  await expect(page.locator("#domain-test1")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove pending.example.test" }).click();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Remove domain" }).click();
  await expect(page.locator("#domain-test0")).toHaveCount(0);
  expect(requests).toEqual([{ confirmDomain: names[1] }, null]);
});

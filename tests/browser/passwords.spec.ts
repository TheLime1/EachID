import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";

test("Vault replaces one password without revealing it and reviews recovery requests", async ({ page }) => {
  const origin = "http://127.0.0.1:3000";
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const id = "32d24e7c-afcb-47f6-b20c-2af67dd3a9f7";
  const inbox = { id: "inbox1", name: "Test", agent: "Test", email: "user@example.test" };
  const changes: object[] = [];
  const reviews: object[] = [];
  const account = { id: "login", identityId: inbox.id, mailbox: inbox, label: "example.test", revision: 7 };
  const change = {
    id, identityId: inbox.id, service: account.label, mailbox: inbox.email, reason: "recovery",
    status: "pending", expiresAt: new Date(Date.now() + 900000).toISOString(), clientId: "test-client",
    inboxUrl: origin + "/workspace?view=Messages&inbox=" + inbox.id,
  };
  let reveals = 0;
  await page.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (url.origin !== origin) return route.abort();
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path === "/workspace") return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>',
    });
    if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (path === "/v1/inbox-prefix") return json({ prefix: null });
    if (path === "/v1/domains") return json([]);
    if (path === "/v1/identities") return json({ items: [inbox], total: 1 });
    if (path === "/v1/messages") return json({ items: [], total: 0 });
    if (path === "/v1/browser") return json({ cloud: false, runs: [] });
    if (path === "/v1/browser/notifications") return json({ items: [] });
    if (path === "/v1/inventory") return json({
      items: [{
        id: "record", identityId: inbox.id, email: inbox.email, name: inbox.name,
        vaultId: account.id, revision: account.revision, hasPassword: true,
        method: "password", status: "active", service: account.label, username: null,
      }],
      total: 1,
    });
    if (path === "/v1/vault") return json({ items: [], total: 0 });
    if (path === "/v1/vault/login") reveals++;
    if (path === "/v1/vault/login/password") {
      expect(req.method()).toBe("PATCH");
      expect(url.search).toBe("");
      changes.push(req.postDataJSON());
      return json({ id: account.id, identityId: inbox.id, revision: ++account.revision });
    }
    if (path === "/v1/password-changes/" + id) return json(change);
    if (path === "/v1/password-changes/" + id + "/review") {
      expect(req.method()).toBe("POST");
      reviews.push(req.postDataJSON());
      change.status = req.postDataJSON().approve ? "approved" : "declined";
      return json(change);
    }
    return route.abort();
  });
  await page.goto(origin + "/workspace?view=Vault&passwordChange=" + id);
  const review = page.getByRole("region", { name: "Password request" });
  await expect(review).toContainText("test-client");
  await review.getByRole("button", { name: "Approve once" }).click();
  await expect(review.getByRole("link", { name: /Open inbox/ })).toHaveAttribute("href", change.inboxUrl);
  await review.getByRole("button", { name: "Revoke approval" }).click();
  await expect(review).toContainText("Request declined");
  expect(reviews).toEqual([{ approve: true }, { approve: false }]);
  await page.getByRole("button", { name: "Manage password for example.test" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage password" });
  await dialog.getByRole("button", { name: "Forgot password" }).click();
  await expect(dialog.getByRole("link", { name: /Open inbox/ })).toHaveAttribute("href", /inbox=inbox1/);
  await expect(dialog.getByRole("link", { name: /Open example/ })).toHaveAttribute("href", "https://example.test/");
  const password = "fixture-new-password";
  await dialog.getByLabel("New password", { exact: true }).fill(password);
  await dialog.getByLabel("Confirm new password").fill("different");
  await dialog.getByRole("checkbox").check();
  const save = dialog.getByRole("button", { name: "Update Vault password" });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("same new password");
  expect(changes).toEqual([]);
  await dialog.getByLabel("Confirm new password").fill(password);
  await save.click();
  await expect(page.getByText("Vault password updated").first()).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(changes).toEqual([{ password, revision: 7, reason: "recovery" }]);
  expect(reveals).toBe(0);
  await expect(page.locator("body")).not.toContainText(password);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(password);
});

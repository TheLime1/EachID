import { prepareVault } from "./vault-fixture";
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";

test("Vault replaces a password locally and uploads only an authenticated next revision", async ({ page }) => {
  const origin = "http://127.0.0.1:3000";
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const inbox = { id: "inbox1", name: "Test", agent: "Test", email: "user@example.test" };
  const changes: object[] = [];
  const account = { id: "login", identityId: inbox.id, mailbox: inbox, label: "example.test", revision: 7 };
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
    if (path === "/v1/vault/login") {
      expect(req.method()).toBe("GET");
      reveals++;
      return json(current);
    }
    if (path === "/v1/vault/login/password") {
      expect(req.method()).toBe("PATCH");
      expect(url.search).toBe("");
      changes.push(req.postDataJSON());
      current = { ...current, revision: 8, sealed: req.postDataJSON().sealed };
      return json({ id: account.id, identityId: inbox.id, revision: ++account.revision });
    }
    return route.abort();
  });
  const vault = await prepareVault(page);
  const username = "fixture-private-username";
  let current = await vault.encrypt(account, { username, password: "fixture-old-password" });
  const firstIv = current.sealed.iv;
  await page.goto(origin + "/workspace?view=Vault");
  await vault.unlock();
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
  expect(changes).toEqual([{ revision: 7, reason: "recovery", sealed: current.sealed }]);
  expect(JSON.stringify(changes)).not.toContain(password);
  expect(JSON.stringify(changes)).not.toContain(username);
  expect(current.sealed.iv).not.toBe(firstIv);
  expect(await vault.decrypt(current)).toEqual({ username, password });
  expect(reveals).toBe(1);
  await expect(page.locator("body")).not.toContainText(username);
  await expect(page.locator("body")).not.toContainText(password);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(password);
  await page.getByRole("button", { name: "Show login" }).click();
  await expect(page.getByText(password, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Lock Vault", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Unlock your Vault" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(password);
  await expect(page.locator("body")).not.toContainText(username);
});

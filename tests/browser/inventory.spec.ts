import { baseURL as origin } from "../fixtures/origin";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("Vault tracks sign-in methods, passwordless accounts and forwarded logins", async ({
  page,
}) => {
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const assets = "apps/web/dist/client/assets/";
  const css = readdirSync(assets)
    .filter((file) =>
      /^(styles|workspace|collections|browser)-.+\.css$/.test(file),
    )
    .map((file) => readFileSync(assets + file, "utf8"))
    .join("\n");
  const id = "0778376e-f085-4fd0-89c5-46eb60594b0a";
  const email = "research.workspace-agent-inbox@long-domain-name.example.test";
  const inbox = {
    id,
    email,
    agent: "Research",
    name: "Research",
    color: "lime",
    icon: "bot",
  };
  const base = {
    id: "vault",
    email,
    identityId: id,
    name: inbox.name,
    service: "saved.test",
    hasPassword: true,
    vaultId: "login" as string | null,
    revision: 1 as number | null,
    username: null as string | null,
    isForwarding: false,
    status: "active",
    method: "password",
  };
  const entries = [base];
  const forward = {
    ...inbox,
    id: "7b6d4834-964a-4237-ac6c-8348e8093139",
    name: "Forward",
    email: "demo.forward@eachid.email",
    isForwarding: true,
  };
  const original = "real-user@example.test";
  const manual = "separate-site-handle";
  const accountLabel = "Personal";
  const password = "local-fixture-only";
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const json = (data: unknown) => route.fulfill({ json: data });
    if (url.origin !== origin) return route.abort();
    if (path === "/workspace")
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
          css +
          '</style><div id="root"></div><script type="module" src="/fixture.js"></script>',
      });
    if (path === "/fixture.js")
      return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (path === "/v1/inbox-prefix") return json({ prefix: "research" });
    if (path === "/v1/browser/notifications") return json({ items: [] });
    if (path === "/v1/forwarding")
      return json({
        destination: forward.email,
        sources: ["other@example.test", original].map((email) => ({
          email, provider: "manual", services: ["forwarded.test"],
        })),
      });
    if (path === "/v1/identities")
      return json({ items: [inbox, { ...forward, linked: true }], total: 2 });
    if (path === "/v1/messages") return json({ items: [], total: 0 });
    if (path === "/v1/vault") {
      if (req.method() === "GET") {
        expect(url.searchParams.get("standalone")).toBe("1");
        return json({ items: [], total: 0 });
      }
      expect(req.method()).toBe("POST");
      expect(req.postDataJSON()).toEqual({
        identityId: forward.id,
        service: "forwarded.test",
        status: "pending",
        accountId: "forwarded",
        loginEmail: original,
        accountLabel,
        username: manual,
        password,
      });
      return json(
        Object.assign(entries[1], {
          hasPassword: true,
          method: "password",
          vaultId: "forwarded-login",
          revision: 1,
          username: null,
        }),
      );
    }
    if (path === "/v1/inventory") {
      if (req.method() === "GET") {
        const status = url.searchParams.get("status");
        const items = entries.filter((e) => !status || e.status === status);
        return json({ items, total: items.length });
      }
      const data = req.postDataJSON();
      if (data.identityId === forward.id) {
        expect(data).toEqual({
          identityId: forward.id,
          service: "forwarded.test",
          status: "pending",
          method: "sso",
          loginEmail: original,
          accountLabel,
          username: manual,
        });
        entries.push({
          ...base,
          ...data,
          id: "forwarded",
          email: forward.email,
          name: forward.name,
          isForwarding: true,
          hasPassword: false,
          vaultId: null,
          revision: null,
        });
        return json(entries[1]);
      }
      expect(data).toEqual({
        identityId: id,
        service: "other.test",
        method: "passwordless",
        status: "pending",
      });
      entries.push({
        ...base,
        ...data,
        id: "new",
        hasPassword: false,
        vaultId: null,
        revision: null,
      });
      return json(entries[1]);
    }
    if (path === "/v1/inventory/new") {
      if (req.method() === "DELETE") {
        expect(url.searchParams.get("status")).toBe(entries[1].status === "pending" ? "pending" : null);
        entries.pop();
        return json({ id: "new" });
      }
      expect(req.method()).toBe("PATCH");
      expect(req.postDataJSON()).toEqual({
        method: "sso",
        status: "active",
        username: null,
      });
      return json(Object.assign(entries[1], req.postDataJSON()));
    }
    return route.abort();
  });
  await page.goto(origin + "/workspace?view=Inventory");
  await expect(
    page.getByRole("heading", { name: "Vault", exact: true }),
  ).toBeVisible();
  const saved = page.getByRole("article").filter({ hasText: "saved.test" });
  await expect(saved.getByRole("button", { name: "Show login" })).toBeVisible();
  for (const width of [1280, 760, 480, 375, 320]) {
    await page.setViewportSize({ width, height: 750 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const nav = page.getByRole("navigation", { name: "Workspace sections" });
    await expect(
      nav.getByRole("link", { name: "Mailboxes", exact: true }),
    ).toBeVisible();
    await expect(nav.getByRole("link", { name: "Inventory" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Vault" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      await nav
        .locator("a")
        .evaluateAll((nodes) =>
          nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
        ),
    ).toBe(true);
  }
  await saved.getByRole("button", { name: /Edit saved/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Your saved login stays encrypted");
  await expect(dialog.getByText("Remove from Vault")).toHaveCount(0);
  await expect(dialog.locator('input[name="username"]')).toHaveCount(0);
  await dialog.getByLabel("Close account editor").click();
  await page.getByRole("button", { name: "Add account" }).click();
  await dialog.getByLabel("Service or website").fill("other.test");
  await dialog.getByLabel("Account mailbox").click();
  await page
    .getByRole("button", { name: /Research.*research.workspace/ })
    .click();
  await dialog.getByLabel("Account status").selectOption("pending");
  await expect(dialog.getByLabel("Password", { exact: true })).toBeVisible();
  await dialog.getByLabel("Sign-in method").selectOption("passwordless");
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add account" }).click();
  const added = page.getByRole("article").filter({ hasText: "other.test" });
  await expect(added).toContainText("Passwordless");
  await page.getByLabel("Filter by status").selectOption("pending");
  await expect(saved).toHaveCount(0);
  const trash = added.getByRole("button", { name: /Delete pending account other/ });
  await trash.click();
  await expect(dialog.getByRole("heading")).toHaveText("Delete pending account?");
  await expect(dialog).toContainText(email);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(added).toBeVisible();
  await added.getByRole("button", { name: /Edit other/ }).click();
  for (const width of [320, 395, 1200]) {
    await page.setViewportSize({ width, height: 750 });
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.EACHID_UI_PREVIEWS)
      await dialog.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/edit-" + width + ".png" });
  }
  await dialog.getByLabel("Account status").selectOption("active");
  await dialog.getByLabel("Sign-in method").selectOption("sso");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("No accounts match these filters."),
  ).toBeVisible();
  await page.getByLabel("Filter by status").selectOption("");
  await expect(added).toContainText("Single sign-on");
  await expect(trash).toHaveCount(0);
  await added.getByRole("button", { name: /Edit other/ }).click();
  await dialog.getByText("Remove from Vault").click();
  await dialog.getByText("Confirm removal").click();
  await expect(added).toHaveCount(0);
  await expect(saved).toBeVisible();
  await page.getByRole("button", { name: "Add account" }).click();
  await dialog.getByLabel("Service or website").fill("other.test");
  await dialog.getByLabel("Account mailbox").click();
  await page.getByRole("button", { name: /Research.*research.workspace/ }).click();
  await dialog.getByLabel("Account status").selectOption("pending");
  await dialog.getByLabel("Sign-in method").selectOption("passwordless");
  await dialog.getByRole("button", { name: "Add account" }).click();
  await trash.click();
  if (process.env.EACHID_UI_PREVIEWS)
    await dialog.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/pending.png" });
  await dialog.getByRole("button", { name: "Delete pending account" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(added).toHaveCount(0);
  await expect(saved).toBeVisible();
  await page.setViewportSize({ width: 320, height: 750 });
  await page.getByRole("button", { name: "Add account" }).click();
  await dialog
    .getByLabel("Service or website")
    .fill("https://forwarded.test/auth");
  await dialog.getByLabel("Account mailbox").click();
  await page.getByRole("button", { name: /Forward.*demo.forward/ }).click();
  const username = dialog.locator('input[name="username"]');
  const source = dialog.locator('select[name="loginEmail"]');
  await expect(source).toHaveAttribute("required", "");
  await expect(source).toHaveValue("");
  await source.selectOption(original);
  await expect(username).not.toHaveAttribute("required", "");
  await dialog.getByLabel("Account label").fill(accountLabel);
  await username.fill(manual);
  await dialog.getByLabel("Sign-in method").selectOption("sso");
  await dialog.getByLabel("Account status").selectOption("pending");
  await dialog.getByRole("button", { name: "Add account" }).click();
  const forwarded = page
    .getByRole("article")
    .filter({ hasText: "forwarded.test" });
  await expect(forwarded).toContainText(manual);
  await expect(forwarded).toContainText(original);
  await expect(forwarded).toContainText(accountLabel);
  await forwarded.getByRole("button", { name: /Add password/ }).click();
  await expect(source).toHaveValue(original);
  await expect(username).toHaveValue(manual);
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Save password" }).click();
  await expect(
    forwarded.getByRole("button", { name: "Show login" }),
  ).toBeVisible();
  await expect(forwarded).not.toContainText(manual);
  await expect(forwarded).toContainText(original);
  await expect(page.locator("body")).not.toContainText(password);
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
  ).not.toContain(password);
});

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("Inventory tracks a passwordless registration separately from a Vault login", async ({
  page,
}) => {
  const origin = "http://127.0.0.1:3000";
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
    status: "active",
    method: "password",
  };
  const entries = [base];
  await page.route("**/*", (route) => {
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
    if (path === "/v1/identities") return json({ items: [inbox], total: 1 });
    if (path === "/v1/messages") return json({ items: [], total: 0 });
    if (path === "/v1/inventory") {
      if (req.method() === "GET") {
        const status = url.searchParams.get("status");
        const items = entries.filter((e) => !status || e.status === status);
        return json({ items, total: items.length });
      }
      const data = req.postDataJSON();
      expect(data).toEqual({
        identityId: id,
        service: "other.test",
        method: "passwordless",
        status: "pending",
      });
      entries.push({ ...base, ...data, id: "new", hasPassword: false });
      return json(entries[1]);
    }
    if (path === "/v1/inventory/new") {
      if (req.method() === "DELETE") {
        entries.pop();
        return json({ id: "new" });
      }
      expect(req.method()).toBe("PATCH");
      expect(req.postDataJSON()).toEqual({ method: "sso", status: "active" });
      return json(Object.assign(entries[1], req.postDataJSON()));
    }
    return route.abort();
  });
  await page.goto(origin + "/workspace?view=Inventory");
  const saved = page.getByRole("article").filter({ hasText: "saved.test" });
  await expect(saved).toContainText("Saved in Vault");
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
    await expect(nav.getByRole("link", { name: "Inventory" })).toHaveAttribute(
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
  await saved.getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Linked to a Vault login");
  await expect(dialog.getByText("Remove from Inventory")).toHaveCount(0);
  await dialog.getByLabel("Close account editor").click();
  await page.getByRole("button", { name: "Add account" }).click();
  await dialog.getByLabel("Service or website").fill("other.test");
  await dialog.getByLabel("Account mailbox").click();
  await page
    .getByRole("button", { name: /Research.*research.workspace/ })
    .click();
  await dialog.getByLabel("Account status").selectOption("pending");
  await dialog.getByRole("button", { name: "Add account" }).click();
  const added = page.getByRole("article").filter({ hasText: "other.test" });
  await expect(added).toContainText("Passwordless");
  await page.getByLabel("Filter by status").selectOption("pending");
  await expect(saved).toHaveCount(0);
  await added.getByRole("button").click();
  await dialog.getByLabel("Account status").selectOption("active");
  await dialog.getByLabel("Sign-in method").selectOption("sso");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("No accounts match these filters."),
  ).toBeVisible();
  await page.getByLabel("Filter by status").selectOption("");
  await expect(added).toContainText("Single sign-on");
  await added.getByRole("button").click();
  await dialog.getByText("Remove from Inventory").click();
  await dialog.getByText("Confirm removal").click();
  await expect(added).toHaveCount(0);
  await expect(saved).toBeVisible();
});

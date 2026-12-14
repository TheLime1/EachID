import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
test("large workspace pages, icons, unread sidebar and mailbox search", async ({
  page,
}) => {
  test.setTimeout(90000);
  const capture = async (name: string) => {
    if (process.env.EACHID_UI_PREVIEWS)
      await page.screenshot({
        path: process.env.EACHID_UI_PREVIEWS + "/" + name + ".png",
      });
  };
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const css = readdirSync("apps/web/dist/client/assets")
    .filter((s) => /^(styles|workspace|collections|browser)-.+\.css$/.test(s))
    .map((s) => '<link rel="stylesheet" href="/assets/' + s + '">')
    .join("");
  const agents = Array.from({ length: 1250 }, (_, i) => ({
    id: "agent" + i,
    name: "Agent " + i,
    agent: "Agent " + i,
    email: "agent" + i + "@example.test",
    color: "lime",
    icon: "gamepad",
  }));
  let read = false;
  const exportsRequested: string[] = [];
  let checked = false;
  const msg = {
    id: "first",
    sender: "sender@example.test",
    subject: "Latest fixture",
    receivedAt: new Date().toISOString(),
    mailbox: agents[0],
    recipient: agents[0].email,
  };
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (url.origin !== "http://127.0.0.1:3000") return route.abort();
    if (path === "/workspace")
      return route.fulfill({
        contentType: "text/html",
        body:
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
          css +
          '<div id="root"></div><script type="module" src="/fixture.js"></script>',
      });
    if (path === "/fixture.js")
      return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (!path.startsWith("/v1/")) return route.continue();
    const json = (value: unknown) => route.fulfill({ json: value });
    if (path === "/v1/browser/subscription") {
      expect(req.method()).toBe("POST");
      expect(req.postDataJSON()).toEqual({});
      if (checked) return json({ active: true, linked: true });
      checked = true;
      return json({
        active: false,
        checkout: "https://whop.com/checkout/fixture/",
      });
    }
    if (path === "/v1/inbox-prefix") return json({ prefix: "demo" });
    if (path === "/v1/domains") return json([]);
    if (path === "/v1/inboxes/preferences")
      return json({
        domains: ["eachid.email"],
        prefix: "demo",
        automatic: true,
        domain: null,
      });
    if (path === "/v1/messages/first") {
      read = true;
      return json({ ...msg, text: "Message opened" });
    }
    if (path === "/v1/vault/export") {
      expect(req.method()).toBe("POST");
      expect(url.search).toBe("");
      const body = req.postDataJSON();
      expect(body.confirmPlaintext).toBe(true);
      exportsRequested.push(body.format);
      return route.fulfill({
        contentType: body.format === "csv" ? "text/csv" : "text/plain",
        body: "fixture-download-" + body.format,
      });
    }
    const size = Number(url.searchParams.get("size")),
      n = Number(url.searchParams.get("page"));
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(25);
    const filtered = agents.filter((a) =>
      a.email.includes(url.searchParams.get("q") ?? ""),
    );
    const rows = filtered.slice((n - 1) * size, n * size);
    if (path === "/v1/identities")
      return json({
        items: rows.map((a) => ({
          ...a,
          linked:
            a.id === "agent0" && url.searchParams.get("forService") === "demo",
        })),
        total: filtered.length,
      });
    if (path === "/v1/vault")
      return json({
        items: rows.map((a) => ({
          id: a.id,
          identityId: a.id,
          label: "Account " + a.name,
          mailbox: a,
        })),
        total: filtered.length,
      });
    if (path === "/v1/messages")
      return json(
        read && url.searchParams.has("unread")
          ? { items: [], total: 0 }
          : {
              items: [{ ...msg, readAt: read ? msg.receivedAt : null }],
              total: 1,
            },
      );
    return route.abort();
  });
  await page.goto("/workspace?view=Agents");
  await expect(page.locator(".agent-row")).toHaveCount(25);
  await expect(page.locator(".ws-content")).toHaveJSProperty("offsetLeft", 232);
  await capture("agents");
  await expect(page.getByRole("link", { name: "Browser" })).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).first().click();
  await expect(page.locator(".agent-row").first()).toContainText("Agent 25");
  await page
    .getByRole("searchbox", { name: "Search agents" })
    .fill("agent1249");
  await expect(page.locator(".agent-row")).toHaveCount(1);
  await page.getByRole("button", { name: "New agent" }).click();
  await page.getByRole("button", { name: "Agent icon" }).click();
  await expect(page.locator(".symbol-grid button")).toHaveCount(30);
  await capture("icon-picker");
  await page.getByRole("button", { name: "gamepad" }).click();
  await page.getByRole("button", { name: "Close editor" }).click();
  const side = page.getByRole("region", { name: "Unread inbox" });
  await side.getByRole("button", { name: /Latest fixture/ }).click();
  await expect(page.getByText("Message opened")).toBeVisible();
  await page.getByRole("button", { name: "Close message" }).click();
  await expect(side).toContainText("All caught up");
  await page.getByRole("link", { name: "Inbox", exact: true }).click();
  await expect(page.locator(".mail-row")).toContainText("Latest fixture");
  await page.setViewportSize({ width: 1100, height: 580 });
  await page.getByRole("button", { name: "Filter by agent" }).click();
  await expect(page.locator(".picker-items button")).toHaveCount(9);
  await expect
    .poll(() =>
      page
        .locator(".picker-popup")
        .evaluate((el) =>
          [el, ...el.querySelectorAll("*")]
            .filter(
              (node) =>
                /auto|scroll/.test(getComputedStyle(node).overflowY) &&
                node.scrollHeight > node.clientHeight,
            )
            .map((node) => node.className),
        ),
    )
    .toEqual(["picker-items"]);
  await capture("picker-scroll");
  await page.setViewportSize({ width: 1280, height: 850 });
  await page
    .getByRole("searchbox", { name: "Search agents" })
    .fill("agent1249");
  await expect(page.getByRole("button", { name: /Agent 1249/ })).toBeVisible();
  await capture("inbox");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Vault", exact: true }).click();
  await expect(page.locator(".vault-row")).toHaveCount(25);
  await capture("vault");
  await page
    .getByRole("searchbox", { name: "Search accounts" })
    .fill("agent1249");
  await expect(page.locator(".vault-row")).toHaveCount(1);
  const exportButton = page.getByRole("button", { name: "Export all" });
  await exportButton.click();
  const dialog = page.getByRole("dialog", { name: "Export all Vault entries" });
  await expect(dialog.getByText(/all pages/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Download CSV" }),
  ).toBeDisabled();
  await capture("vault-export");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(exportsRequested).toEqual([]);
  for (const format of ["csv", "txt"]) {
    await exportButton.click();
    if (format === "txt")
      await dialog.getByRole("radio", { name: "Text (.txt)" }).check();
    const submit = dialog.getByRole("button", {
      name: "Download " + format.toUpperCase(),
    });
    await expect(submit).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    const waiting = page.waitForEvent("download");
    await submit.click();
    const file = await waiting;
    await expect(
      page.getByText("Vault download started").first(),
    ).toBeVisible();
    expect(file.suggestedFilename()).toBe("eachid-vault." + format);
    expect(readFileSync(await file.path(), "utf8")).toBe(
      "fixture-download-" + format,
    );
    await file.delete();
    await expect(page.getByText(/fixture-download/)).toHaveCount(0);
  }
  expect(exportsRequested).toEqual(["csv", "txt"]);
  await page.getByRole("button", { name: "New login" }).click();
  await page.getByLabel("App name or website").fill("Demo");
  await page.getByRole("button", { name: "Mailbox" }).click();
  await expect(
    page.getByRole("button", { name: /Agent 0.*already linked/ }),
  ).toBeDisabled();
  await page
    .getByRole("searchbox", { name: "Search agents" })
    .fill("agent1248");
  await page.getByRole("button", { name: /Agent 1248/ }).click();
  await expect(page.locator('input[name="identityId"]')).toHaveValue(
    "agent1248",
  );
  await page.getByRole("button", { name: "Close editor" }).click();
  for (const view of ["Vault", "Agents", "Inbox"]) {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.getByRole("link", { name: view, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: view, exact: true }),
    ).toBeVisible();
    await capture("mobile-" + view);
    if (view === "Vault") {
      await exportButton.click();
      await expect(dialog.getByRole("checkbox")).toBeInViewport();
      await capture("mobile-vault-export");
      await page.keyboard.press("Escape");
    }
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  }
  await page.goto("/workspace?view=Overview&plan=cloud");
  await page.getByRole("button", { name: "Check subscription" }).click();
  await expect(
    page.getByRole("link", { name: "Subscribe on Whop" }),
  ).toHaveAttribute("href", "https://whop.com/checkout/fixture/");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.locator(".cloud-plan")).toContainText("Cloud is active");
  await expect(
    page.getByRole("link", { name: "Subscribe on Whop" }),
  ).toHaveCount(0);
});

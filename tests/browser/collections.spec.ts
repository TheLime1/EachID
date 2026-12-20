import { prepareVault } from "./vault-fixture";
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
// Paint real scrollbars in this layout suite, including in headless Chromium.
test.use({
  launchOptions: {
    executablePath: process.env.CHROMIUM_PATH,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  },
});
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
  let reveals = 0;
  const exportsRequested: string[] = [];
  let checked = false, linked = false;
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
    if (path === "/v1/browser/notifications") return json({ items: [] });
    if (path === "/v1/browser/usage") return json({
      plan: linked ? "active" : "unlinked", from: "2026-12-01T00:00:00Z", until: "2027-01-01T00:00:00Z",
      creditsIncluded: linked ? 200 : null, creditsUsed: 1, creditsRemaining: linked ? 199 : null,
      started: 1, succeeded: 1, failed: 0, cancelled: 0, sessions: 1, modelCalls: 2,
      daily: [{ date: "2026-12-01", credits: 1 }], pending: false,
      nextPaymentAt: null, cancelAtPeriodEnd: null, manageUrl: null,
    });
    if (path === "/v1/browser/subscription") {
      expect(req.method()).toBe("POST");
      expect(req.postDataJSON()).toEqual({});
      if (checked) {
        linked = true;
        return json({ active: true, linked: true });
      }
      checked = true;
      return json({
        active: false,
        checkout: "https://whop.com/checkout/fixture/",
      });
    }
    if (path === "/v1/inbox-prefix") return json({ prefix: "demo" });
    if (path === "/v1/domains")
      return json(
        ["example.test", "agents.example.test", "mail.example.test"].map(
          (name, i) => ({
            name,
            id: "test" + i,
            mailboxCount: i,
            verifiedAt: msg.receivedAt,
            routingVerifiedAt: msg.receivedAt,
          }),
        ),
      );
    if (path === "/v1/domains/test0/setup")
      return json({
        provider: { name: "DNS provider", settingsUrl: null },
        record: {
          type: "TXT",
          name: "_eachid.example.test",
          host: "_eachid",
          value: "example",
          present: true,
        },
        routing: {
          status: "ready",
          message: "Ready",
          records: [],
          currentMx: [],
        },
      });
    if (path.startsWith("/v1/vault/agent")) {
      expect(req.method()).toBe("GET");
      reveals++;
      const id = path.split("/").at(-1)!;
      const agent = agents.find(a => a.id === id)!;
      const row = { id, identityId: id === "agent2" ? null : id, label: "Account " + agent.name, revision: 1 };
      return json(await vault.encrypt(row, id === "agent2"
        ? { value: "legacy-fixture" }
        : { username: "demo-user", password: id === "agent1" ? "test".repeat(90) : "demo-only-123" }));
    }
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
      expect(body).toEqual({ format: expect.stringMatching(/^(csv|txt)$/), confirmPlaintext: true });
      exportsRequested.push(body.format);
      return json([
        await vault.encrypt(
          { id: "agent0", identityId: "agent0", label: "example.test", revision: 1 },
          { username: 'a,"b"', password: "fixture-download" },
        ),
        await vault.encrypt(
          { id: "agent2", identityId: null, label: "Legacy", revision: 1 },
          { value: "legacy-fixture" },
        ),
      ]);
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
    if (path === "/v1/vault") {
      expect(url.searchParams.get("standalone")).toBe("1");
      const items = rows.filter((a) => a.id === "agent2").map((a) => ({
        id: a.id, identityId: null, revision: 1, label: "Account " + a.name,
      }));
      return json({ items, total: items.length });
    }
    if (path === "/v1/inventory")
      return json({
        items: rows.filter((a) => a.id !== "agent2").map((a) => ({
          id: "account-" + a.id,
          vaultId: a.id,
          revision: 1,
          identityId: a.id,
          service: "Account " + a.name,
          method: "password",
          status: "active",
          hasPassword: true,
          username: null,
          email: a.email,
          name: a.name,
        })),
        total: filtered.filter((a) => a.id !== "agent2").length,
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
  const vault = await prepareVault(page);
  await page.goto("/workspace?view=Agents");
  await expect(page.getByRole("heading", { name: "Mailboxes", exact: true })).toBeVisible();
  const sections = page.getByRole("navigation", { name: "Workspace sections" });
  await expect(sections.getByRole("link", { name: "Mailboxes" })).toHaveAttribute("aria-current", "page");
  await expect(sections.getByRole("link", { name: "Inventory" })).toHaveCount(0);
  await expect(sections.getByRole("link", { name: "Vault" })).toHaveAttribute("href", "/workspace?view=Vault");
  await expect(page.locator(".agent-row")).toHaveCount(25);
  await expect(page.locator(".ws-content")).toHaveJSProperty("offsetLeft", 232);
  const checkActions = async () => {
    const actions = page.locator(".agent-actions").first();
    const mark = await actions.getByRole("button").boundingBox();
    const open = await actions.getByRole("link").boundingBox();
    expect(mark && open && (mark.x + mark.width <= open.x || mark.y + mark.height <= open.y)).toBeTruthy();
  };
  const icon = sections.getByRole("link", { name: "Mailboxes" }).locator("svg");
  const before = await icon.boundingBox();
  await page.evaluate(()=>window.scrollTo(0,600));
  await expect.poll(()=>icon.boundingBox()).toEqual(before);
  await page.evaluate(()=>window.scrollTo(0,0));
  await checkActions();
  await capture("agents");
  const scrollbar = (el: Element) => ({
    arrow: getComputedStyle(el, "::-webkit-scrollbar-button").display,
    color: getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor,
    width: getComputedStyle(el, "::-webkit-scrollbar").width,
    native: getComputedStyle(el).scrollbarWidth,
  });
  const minimal = {
    arrow: "none",
    // Chromium builds differ in whether a queried thumb reports its hover state.
    color: expect.stringMatching(/^rgb\((166, 220, 49|192, 255, 24)\)$/),
    width: "8px",
    native: "auto",
  };
  expect(
    await page.evaluate(
      () => innerWidth - document.documentElement.clientWidth,
    ),
  ).toBe(8);
  expect(await page.locator("html").evaluate(scrollbar)).toEqual(minimal);
  await page.getByRole("button", { name: "Manage account" }).click();
  for (const [width, height] of [
    [1280, 800],
    [360, 640],
    [760, 360],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("dialog")).toHaveCSS("height", height + "px");
    await expect(page.locator(".account-card")).toHaveCSS(
      "width",
      width + "px",
    );
    await expect(page.locator("html")).toHaveCSS("overflow", "hidden");
    expect(
      await page
        .locator(".account-settings")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBe(0);
  }
  await page.getByRole("button", { name: "Close modal" }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  const layout = (name: string) =>
    page.getByRole("button", { name: name + " view", exact: true });
  await layout("Grid").click();
  await expect(layout("Grid")).toHaveAttribute("aria-pressed", "true");
  await checkActions();
  await capture("agents-grid");
  await expect(page.getByRole("link", { name: "Browser" })).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).first().click();
  await expect(page.locator(".agent-row").first()).toContainText("Agent 25");
  await layout("List").click();
  await expect(page.locator(".agent-row").first()).toContainText("Agent 25");
  await layout("Grid").click();
  await page
    .getByRole("searchbox", { name: "Search mailboxes" })
    .fill("agent1249");
  await expect(page.locator(".agent-row")).toHaveCount(1);
  await page.getByRole("button", { name: "New mailbox" }).click();
  const createMailbox = page.getByRole("dialog", { name: "New mailbox" });
  await expect(createMailbox.getByRole("textbox", { name: "Display name" })).toBeEditable();
  await expect(createMailbox).toContainText("This email address is permanent.");
  await createMailbox.getByRole("button", { name: "Mailbox icon" }).click();
  await expect(page.locator(".symbol-grid button")).toHaveCount(30);
  await capture("icon-picker");
  await page.getByRole("button", { name: "gamepad" }).click();
  await page.getByRole("button", { name: "Close editor" }).click();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.locator(".ws-metric")).toHaveCount(3);
  const side = page.getByRole("region", { name: "Unread inbox" });
  await side.getByRole("button", { name: "Collapse inbox shortcuts" }).click();
  await expect(side.locator(".unread-link")).toBeHidden();
  await side.getByRole("button", { name: "Expand inbox shortcuts" }).click();
  await side.getByRole("button", { name: /Latest fixture/ }).click();
  await expect(page.getByText("Message opened")).toBeVisible();
  // Radix disables background pointer events. Include the cards in hit testing
  // so a card painted over the dialog can't pass as an unobstructed reader.
  const cardLayers = () => page.locator(".ws-metric").evaluateAll((cards) =>
    cards.map((card) => {
      const { x, y, width, height } = card.getBoundingClientRect();
      const style = (card as HTMLElement).style;
      const previous = style.pointerEvents;
      style.pointerEvents = "auto";
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      style.pointerEvents = previous;
      return top?.closest(".mail-reader") ? "reader" : top?.closest(".mail-shade") ? "shade" : "uncovered";
    }),
  );
  await capture("overview-reader");
  expect(await cardLayers()).toEqual(["shade", "reader", "reader"]);
  await page.getByRole("button", { name: "Expand reader" }).click();
  expect(await cardLayers()).toEqual(["reader", "reader", "reader"]);
  await page.getByRole("button", { name: "Close message" }).click();
  await expect(side).toContainText("All caught up");
  await page.getByRole("link", { name: "Inbox", exact: true }).click();
  await expect(page.locator(".mail-row")).toContainText("Latest fixture");
  await page.setViewportSize({ width: 1100, height: 580 });
  await page.getByRole("button", { name: "Filter by mailbox" }).click();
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
  expect(await page.locator(".picker-items").evaluate(scrollbar)).toEqual(
    minimal,
  );
  await page.setViewportSize({ width: 1280, height: 850 });
  await page
    .getByRole("searchbox", { name: "Search mailboxes" })
    .fill("agent1249");
  await expect(page.getByRole("button", { name: /Agent 1249/ })).toBeVisible();
  await capture("inbox");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Vault", exact: true }).click();
  await vault.unlock();
  await expect(page.locator(".vault-row")).toHaveCount(25);
  await expect(layout("List")).toHaveAttribute("aria-pressed", "true");
  await capture("vault");
  const first = page.locator(".vault-row").first();
  const reveal = first.getByRole("button", { name: "Show login" });
  const rowHeight = await first.evaluate((el) => el.clientHeight);
  expect(rowHeight).toBeLessThan(60);
  expect(reveals).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (s: string) => {
          if (s !== "demo-user" && s !== "demo-only-123")
            throw Error("Unexpected clipboard data");
          document.body.dataset.copied =
            s === "demo-user" ? "username" : "password";
        },
      },
    });
  });
  await reveal.click();
  await expect(first.getByText("demo-only-123")).toBeVisible();
  await expect(first.getByText("demo-user")).toBeVisible();
  expect(await first.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(
    rowHeight + 1,
  );
  await capture("vault-revealed");
  await layout("Grid").click();
  await expect(first.getByText("demo-only-123")).toBeVisible();
  await capture("vault-grid");
  expect(reveals).toBe(1);
  for (const field of ["username", "password"]) {
    await first.getByRole("button", { name: "Copy " + field }).click();
    await expect(page.locator("body")).toHaveAttribute("data-copied", field);
  }
  await first.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByText("demo-only-123")).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal secret" }).click();
  await expect(page.getByText("legacy-fixture")).toBeVisible();
  await page
    .getByRole("button", { name: "Remove Account Agent 2 from Vault" })
    .click();
  await expect(page.getByText("legacy-fixture")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await layout("List").click();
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
      format === "csv"
        ? 'website,username,password\r\n"https://example.test","a,""b""","fixture-download"\r\n"Legacy","","legacy-fixture"\r\n'
        : 'Website: https://example.test\r\nUsername: a,"b"\r\nPassword: fixture-download\r\n\r\nWebsite: Legacy\r\nUsername: \r\nPassword: legacy-fixture\r\n\r\n',
    );
    await file.delete();
    await expect(page.getByText(/fixture-download/)).toHaveCount(0);
  }
  expect(exportsRequested).toEqual(["csv", "txt"]);
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByLabel("Service or website").fill("Demo");
  await page.getByRole("button", { name: "Account mailbox", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Agent 0.*already linked/ }),
  ).toBeDisabled();
  await page
    .getByRole("searchbox", { name: "Search mailboxes" })
    .fill("agent1248");
  await page.getByRole("button", { name: /Agent 1248/ }).click();
  await expect(page.getByRole("dialog")).toContainText("agent1248@example.test");
  await page.getByRole("button", { name: "Close account editor" }).click();
  await page.getByRole("link", { name: "Domains", exact: true }).click();
  await expect(page.locator(".domain-row")).toHaveCount(4);
  await layout("Grid").click();
  await capture("domains-grid");
  const dnsButton = page
    .locator("#domain-test0")
    .getByRole("button", { name: "DNS setup" });
  await dnsButton.click();
  await expect(
    page.getByRole("table", { name: "Required DNS records" }),
  ).toBeVisible();
  await layout("List").click();
  await expect(dnsButton).toHaveAttribute("aria-expanded", "true");
  await dnsButton.click();
  await layout("Grid").click();
  for (const view of ["Vault", "Mailboxes", "Domains", "Inbox"]) {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.getByRole("link", { name: view, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: view, exact: true }),
    ).toBeVisible();
    if (view === "Mailboxes") {
      const title = await page.locator(".ws-page-heading h1").boundingBox();
      const tools = await page.locator(".ws-page-heading .ws-heading-actions").boundingBox();
      expect(title && tools && title.y + title.height <= tools.y).toBeTruthy();
      await checkActions();
    }
    await capture("mobile-" + view);
    if (view === "Vault") {
      await vault.unlock();
      await expect(layout("List")).toHaveAttribute("aria-pressed", "true");
      await reveal.click();
      await expect(first.getByText("demo-only-123")).toBeVisible();
      await capture("mobile-vault-login");
      await layout("Grid").click();
      await capture("mobile-vault-grid");
      await first.getByRole("button", { name: "Hide" }).click();
      const long = page.locator(".vault-row").nth(1);
      await long.getByRole("button", { name: "Show login" }).click();
      await expect(long.locator(".vault-secret code")).toHaveText(
        "test".repeat(90),
      );
      expect(
        await long.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await long.getByRole("button", { name: "Hide" }).click();
      await exportButton.click();
      await expect(dialog.getByRole("checkbox")).toBeInViewport();
      await capture("mobile-vault-export");
      await page.keyboard.press("Escape");
    }
    if (view === "Mailboxes" || view === "Domains")
      await expect(layout("Grid")).toHaveAttribute("aria-pressed", "true");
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
    page.getByRole("link", { name: "Subscribe to Cloud" }),
  ).toHaveAttribute("href", "https://whop.com/checkout/fixture/");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.locator(".cloud-plan")).toContainText("Cloud · Active");
  await expect(
    page.getByRole("link", { name: "Subscribe to Cloud" }),
  ).toHaveCount(0);
});

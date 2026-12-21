import { baseURL as origin } from "../fixtures/origin";
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const agent = {
  id: "agent1",
  name: "Research",
  email: "research@example.test",
  agent: "Research",
};
const id = "53992c8f-50bf-4d36-985c-301f453a53a3";
const review = "/workspace?view=Overview&task=" + id;
const job = {
  id,
  identityId: agent.id,
  email: agent.email,
  target: "https://example.test/",
  task: "benchmark",
  mode: "cloud",
  status: "pending",
  phase: "signup",
  retries: 0,
  timings: {},
  credits: 0,
  pendingCredits: false,
  creditsWaived: false,
};
let bundle: Buffer;
test.beforeAll(() => {
  bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
});

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/workspace":
      case "/benchmark":
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>',
        });
      case "/fixture.js":
        return route.fulfill({ contentType: "text/javascript", body: bundle });
      case "/v1/inbox-prefix":
        return route.fulfill({ json: { prefix: "demo" } });
      case "/v1/domains":
        return route.fulfill({ json: [] });
      case "/v1/identities":
        return route.fulfill({ json: { items: [agent], total: 1 } });
      case "/v1/messages":
        return route.fulfill({ json: { items: [], total: 0 } });
      default:
        return route.abort();
    }
  });
});

test("Hide spam applies to the inbox and unread shortcuts, and shows the original recipient", async ({ page }) => {
  const mail = {
    id: "forwarded", sender: "sender@example.test", recipient: "demo.forward@eachid.email",
    originalRecipient: "original@example.test", subject: "Welcome", receivedAt: new Date().toISOString(),
  };
  await page.route(origin + "/v1/messages**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/forwarded")) return route.fulfill({ json: { ...mail, text: "Hello" } });
    const items = [mail];
    if (url.searchParams.get("hideSpam") !== "true") items.push({ ...mail, id: "spam", subject: "Newsletter" });
    return route.fulfill({ json: { items, total: items.length } });
  });
  await page.goto("/workspace?view=Messages");
  const toggle = page.getByRole("switch", { name: "Hide spam" });
  await expect(toggle).toBeChecked();
  await expect(page.locator(".mail-row")).toHaveCount(1);
  await expect(page.locator(".unread-link")).toHaveCount(1);
  await page.locator(".mail-row").click();
  await expect(page.getByRole("dialog")).toContainText(mail.originalRecipient);
  await page.getByRole("button", { name: "Close message" }).click();
  await toggle.click();
  await expect(page.locator(".unread-link")).toHaveCount(2);
  await expect(page.locator(".mail-row")).toHaveCount(2);
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator(".mail-row")).toHaveCount(2);
});

test("Mailbox numbering keep automatic numbering and omit saved domain choices", async ({ page }) => {
  let automatic = true;
  await page.route(origin + "/v1/inboxes/preferences", (route) => {
    if (route.request().method() === "PATCH") {
      expect(route.request().postDataJSON()).toEqual({ automatic: false });
      automatic = false;
    }
    return route.fulfill({ json: {
      domains: ["eachid.email", "example.test"], domain: null, prefix: "demo", automatic,
    } });
  });
  await page.goto("/workspace?view=Agents");
  await page.getByRole("button", { name: "Mailbox numbering" }).click();
  const dialog = page.getByRole("dialog", { name: "Mailbox numbering" });
  await expect(dialog.getByText("Default domain")).toHaveCount(0);
  await expect(dialog).toContainText("reuse a mailbox");
  const numbered = dialog.getByRole("checkbox", { name: "Automatically number new mailboxes" });
  await expect(numbered).toBeChecked();
  await numbered.uncheck();
  await dialog.getByRole("button", { name: "Save preferences" }).click();
  await expect.poll(() => automatic).toBe(false);
});

test("Inbox can mark a selected mailbox or every mailbox as read", async ({ page }) => {
  const requests: unknown[] = [];
  const mail = {
    id: "1", sender: "demo@example.test", recipient: agent.email,
    subject: "Test message", receivedAt: new Date().toISOString(),
  };
  await page.route(origin + "/v1/messages**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/v1/messages/read-all") {
      expect(req.method()).toBe("POST");
      requests.push(req.postDataJSON());
      return route.fulfill({ json: { updated: 1 } });
    }
    const items = requests.length && url.searchParams.has("unread") ? [] : [mail];
    return route.fulfill({ json: { items, total: items.length } });
  });
  await page.goto("/workspace?view=Messages&inbox=" + agent.id);
  const read = page.getByRole("button", { name: "Mark all as read", exact: true });
  await expect(page.locator(".unread-link")).toHaveCount(1);
  await read.click();
  await expect(page.locator(".unread-link")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).not.toHaveURL(/inbox=/);
  await read.click();
  await expect.poll(() => requests).toEqual([{ inbox: agent.id }, {}]);
});

test("visiting forwarding settings leaves a reset mailbox disabled until the owner enables it", async ({ page }) => {
  let enabled = false;
  const destination = "demo.forward@eachid.email";
  await page.route(origin + "/v1/forwarding", route =>
    route.fulfill({ json: { destination: enabled ? destination : null, sources: [] } }));
  await page.route(origin + "/v1/forwarding/enable", route => {
    expect(route.request().method()).toBe("POST");
    enabled = true;
    return route.fulfill({ json: { destination } });
  });
  await page.goto("/workspace?view=Agents&forwarding=setup");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Forwarding is off");
  await expect(dialog).not.toContainText(destination);
  expect(enabled).toBe(false);
  await dialog.getByRole("button", { name: "Enable forwarding" }).click();
  await expect(dialog).toContainText(destination);
});

test("Forward keeps provider setup separate from website logins", async ({ page }) => {
  const destination = "demo.forward@eachid.email";
  const mailbox = { ...agent, name: "Forward", email: destination, isForwarding: true };
  await page.route(origin + "/v1/identities**", (route) =>
    route.fulfill({ json: { items: [mailbox], total: 1 } }),
  );
  const sources = [{ email: "original@example.test", provider: "manual", services: ["site.test"] }];
  await page.route(origin + "/v1/forwarding**", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { destination, sources } });
  });
  await page.goto("/workspace?view=Agents");
  await expect(page.getByLabel("Change color for Forward")).toBeVisible();
  await expect(page.getByLabel("Change icon for Forward")).toHaveCount(0);
  await page.getByRole("link", { name: "Manage forwarding" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(destination);
  await expect(dialog.getByLabel("Mail provider").locator("option")).toHaveCount(6);
  await expect(dialog.getByRole("button", { name: "Connect Outlook" })).toHaveCount(0);
  await expect(dialog.getByText("Add address")).toHaveCount(0);
  await expect(dialog.getByLabel("Login email")).toHaveCount(0);
  await expect(dialog).not.toContainText("site.test");
  await expect(dialog.locator(".forward-source")).toContainText("original@example.test");
  await expect(dialog.getByRole("button", { name: "Test delivery" })).toBeVisible();
});

test("Forwarding settings fit a mobile screen with multiple long addresses", async ({ page }) => {
  await page.setViewportSize({width: 375, height: 760});
  const destination = "user".repeat(9) + ".forward@eachid.email";
  const sources = Array.from({length: 10}, (_, i) => ({
    email: "original".repeat(6) + i + "@example.test", provider: "manual", services: ["demo.example.test"],
  }));
  await page.route(origin + "/v1/forwarding", route =>
    route.fulfill({ json: {destination, sources} }));
  await page.goto("/workspace?view=Agents&forwarding=setup");
  for (const name of readdirSync("apps/web/dist/client/assets").filter(n => /^(styles|workspace|collections)-.+\.css$/.test(n)))
    await page.addStyleTag({path: "apps/web/dist/client/assets/" + name});
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Connect Outlook" })).toHaveCount(0);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await dialog.getByLabel("Mail provider").selectOption("Hotmail");
  await expect(dialog.getByRole("button", { name: /copy .*prompt/i })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Copy forwarding prompt" }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain(destination);
  expect(prompt).toContain("https://outlook.live.com");
  await expect(dialog.locator(".forward-source")).toHaveCount(10);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.EACHID_UI_PREVIEWS)
    await page.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/forwarding.png" });
  await dialog.getByRole("button", { name: "Remove" }).last().click();
  await expect(dialog).toContainText(sources[9].email);
  await expect(dialog.getByRole("button", { name: "Remove address" })).toBeVisible();
});

test("unread reader keeps both neighbors through read receipts, then closes on deletion", async ({
  page,
}) => {
  const messages = ["new", "middle", "old"].map((id) => ({
    id,
    subject: id,
    sender: "sender@example.test",
    recipient: agent.email,
    receivedAt: new Date().toISOString(),
  }));
  const read = new Set<string>();
  await page.route(origin + "/v1/messages**", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/")[3];
    if (!id) {
      const items = messages.filter(
        (m) => !url.searchParams.has("unread") || !read.has(m.id),
      );
      return route.fulfill({ json: { items, total: items.length } });
    }
    if (route.request().method() === "DELETE") {
      messages.splice(
        messages.findIndex((m) => m.id === id),
        1,
      );
      return route.fulfill({ status: 204 });
    }
    read.add(id);
    return route.fulfill({ json: { text: "Body " + id } });
  });
  await page.goto("/workspace?view=Messages");
  await page.getByRole("button", { name: "Unread only" }).click();
  const rows = page.locator(".mail-row");
  await rows.nth(1).click();
  await expect(rows).toHaveCount(2);
  const newer = page.getByRole("button", { name: "Newer message" });
  const older = page.getByRole("button", { name: "Older message" });
  await expect(older).toBeEnabled();
  await newer.click();
  await expect(page.getByText("Body new")).toBeVisible();
  await expect(rows).toHaveCount(1);
  await older.click();
  await expect(page.getByText("Body middle")).toBeVisible();
  await older.click();
  await expect(page.getByText("Body old")).toBeVisible();
  await page.getByRole("button", { name: "Delete message" }).click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Unread only" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText("middle");
});

test("workspace links to permissions and copies the hosted setup prompt", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/workspace?view=Messages");
  await page.getByRole("button", { name: "Connect an agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect an agent" });
  await expect(dialog.getByRole("link", { name: "Review permissions" })).toBeVisible();
  await dialog.getByRole("button", { name: "Copy agent setup" }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("https://api.eachid.dev/mcp");
  expect(prompt).toContain("vault:read");
  expect(prompt).toContain("read_saved_login");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("a signed-in user can open and reopen Vault without setup or a separate key", async ({ page }) => {
  const requests: string[] = [];
  const empty = { items: [], total: 0 };
  await page.route(origin + "/v1/inventory**", route => route.fulfill({ json: empty }));
  await page.route(origin + "/v1/vault**", route => {
    const req = route.request();
    requests.push(req.method() + " " + new URL(req.url()).pathname);
    return route.fulfill({ json: empty });
  });
  await page.goto("/workspace?view=Vault");
  const emptyState = page.getByText("Add your first account to Vault.");
  await expect(emptyState).toBeVisible();
  await page.reload();
  await expect(emptyState).toBeVisible();
  await expect(page.getByRole("button", { name: "Add account" })).toBeEnabled();
  expect(requests).toEqual(["GET /v1/vault", "GET /v1/vault"]);
});

test("export still requires a fresh session without setting up a key", async ({ page }) => {
  let attempts = 0;
  await page.route(origin + "/v1/inventory**", route =>
    route.fulfill({ json: { items: [], total: 0 } }));
  await page.route(origin + "/v1/vault**", route => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [
        { id: "secret", identityId: null, label: "Example", revision: 1 },
      ], total: 1 } });
    expect(route.request().url()).toBe(origin + "/v1/vault/export");
    attempts++;
    return route.fulfill({ status: 403, json: { clerk_error: { reason: "reverification-error" } } });
  });
  await page.goto("/workspace?view=Vault");
  await page.getByRole("button", { name: "Export all" }).click();
  const dialog = page.getByRole("dialog", { name: "Export all Vault entries" });
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Download CSV" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in again with GitHub" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out and continue" }).click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__fixtureRedirect"))).toBe("/workspace?view=Vault");
  expect(attempts).toBe(1);
});

test("Vault picker refreshes after both save and removal inside the cache lifetime", async ({
  page,
}) => {
  let linked = false;
  await page.route(origin + "/v1/identities?forService=demo**", (route) =>
    route.fulfill({ json: { items: [{ ...agent, linked }], total: 1 } }),
  );
  const login = {
    id: "login",
    label: "Demo",
    identityId: agent.id,
    mailbox: agent,
  };
  let recorded = false;
  await page.route(origin + "/v1/inventory**", (route) =>
    route.fulfill({ json: {
      items: recorded ? [{
        id: "record", identityId: agent.id, service: login.label,
        name: agent.name, email: agent.email, vaultId: linked ? login.id : null,
        method: "password", status: "active", hasPassword: linked,
        revision: linked ? 1 : null, username: null,
      }] : [],
      total: Number(recorded),
    }}),
  );
  await page.route(origin + "/v1/vault**", async (route) => {
    switch (route.request().method()) {
      case "POST":
        expect(route.request().postDataJSON()).toEqual({
          service: "Demo", identityId: agent.id, status: "active",
          username: agent.email, password: "fictional-form-test",
        });
        recorded = true;
        linked = true;
        return route.fulfill({ json: login, status: 201 });
      case "DELETE":
        expect(new URL(route.request().url()).pathname).toBe("/v1/vault/" + login.id);
        linked = false;
        return route.fulfill({ status: 204 });
      default:
        return route.fulfill({
          json: { items: [], total: 0 },
        });
    }
  });
  await page.goto("/workspace?view=Vault");
  const open = page.getByRole("button", { name: "Add account", exact: true });
  const choice = page.getByRole("button", { name: /Research/ });
  async function showChoices() {
    await page.getByLabel("Service or website").fill("Demo");
    await page.getByRole("button", { name: "Account mailbox", exact: true }).click();
  }
  await open.click();
  await showChoices();
  await choice.click();
  await page
    .getByLabel("Password", { exact: true })
    .fill("fictional-form-test");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.locator(".vault-row")).toHaveCount(1);
  await open.click();
  await showChoices();
  await expect(choice).toContainText("already linked");
  await expect(choice).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close account editor" }).click();
  await page.getByRole("button", { name: "Remove Demo login" }).click();
  await page.getByRole("button", { name: "Remove permanently" }).click();
  await expect(page.locator(".vault-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add password for Demo" })).toBeVisible();
  await open.click();
  await showChoices();
  await expect(choice).toBeEnabled();
});

test("Cloud approval describes the hosted browser and the task's verification flow", async ({
  page,
}) => {
  for (const task of ["signup", "signin", "benchmark"]) {
    await page.route(
      origin + "/v1/browser/" + id,
      (route) => route.fulfill({ json: { ...job, task } }),
      { times: 1 },
    );
    await page.goto(review);
    const form = page.locator(".bm-panel form");
    await expect(form).toContainText("temporary Cloud browser");
    await expect(form).toContainText(
      task === "signup"
        ? "generated password"
        : task === "signin"
          ? "saved Vault username"
          : "disposable password",
    );
    await expect(form).toContainText(
      task === "benchmark"
        ? "marks it read and enters the code automatically"
        : "Cloud won’t read your mail",
    );
    await expect(form.getByRole("checkbox")).not.toBeChecked();
    await expect(form).not.toContainText("$");
    if (task === "benchmark") await expect(form).toContainText("no Vault access");
    if (task !== "benchmark") {
      await expect(page.locator(".task-heading")).toContainText(
        task === "signup" ? "Sign up for example.test" : "Sign in to example.test",
      );
      await expect(page.getByRole("link", { name: "Open example.test in a new tab" }))
        .toHaveAttribute("rel", "noopener noreferrer");
    }
  }
});

test("Cloud credits refresh until settled or timed out, with a manual retry", async ({
  page,
}) => {
  const now = new Date("2026-01-01T12:00:00Z");
  await page.clock.install({ time: now });
  let pending = true,
    reads = 0;
  await page.route(origin + "/v1/browser/" + id, (route) => {
    reads++;
    return route.fulfill({
      json: {
        ...job,
        status: "success",
        phase: "complete",
        email: "",
        target: "",
        startedAt: now.toISOString(),
        endedAt: now.toISOString(),
        credits: pending ? 1 : 3,
        pendingCredits: pending,
      },
    });
  });
  await page.goto(review);
  await expect(page.getByText(/Deleted mailbox/)).toBeVisible();
  const refresh = page.getByRole("button", { name: "Refresh credits" });
  await page.getByText("Timing and credits").click();
  await expect(page.getByText(/Credits pending/)).toBeVisible();
  pending = false;
  await page.clock.fastForward(60_000);
  await expect(page.getByText("3 credits used")).toBeVisible();
  await expect(page.locator(".bm-report")).not.toContainText("$");
  await expect(refresh).toHaveCount(0);
  await page.clock.fastForward(300_000);
  expect(reads).toBe(2);
  pending = true;
  await page.reload();
  await expect(refresh).toBeVisible();
  await page.clock.fastForward(60_000);
  expect(reads).toBe(3);
  pending = false;
  await refresh.click();
  await expect(refresh).toHaveCount(0);
  expect(reads).toBe(4);
});

test("completed Local exercise links to the report without starting a second run", async ({
  page,
}) => {
  let starts = 0;
  await page.route(origin + "/v1/browser/" + id + "**", (route) => {
    if (route.request().method() === "POST") {
      starts++;
      return route.fulfill({
        json: { grant: "fixture", email: agent.email, phase: "signin" },
      });
    }
    return route.fulfill({
      json: {
        ...job,
        mode: "local",
        status: starts ? "success" : "running",
        phase: starts ? "complete" : "signin",
        startedAt: new Date().toISOString(),
        timings: { signin: 2500 },
      },
    });
  });
  await page.route(origin + "/v1/exercise/" + id, (route) =>
    route.fulfill({ json: { phase: "complete" } }),
  );
  await page.route(origin + "/v1/identities", route => route.fulfill({json: [agent]}));
  await page.route(origin + "/v1/browser", route => {
    if (route.request().method() !== "POST") return route.fallback();
    expect(route.request().postDataJSON()).toEqual({
      mode: "local", task: "benchmark", identityId: agent.id, idempotencyKey: expect.any(String),
    });
    return route.fulfill({json: {id}});
  });
  await page.goto("/benchmark");
  await page.getByLabel("Practice mailbox").selectOption(agent.id);
  await page.getByRole("button", {name: "Start private test"}).click();
  await expect(page).toHaveURL("/benchmark?id=" + id);
  await page.getByLabel("Email", { exact: true }).fill(agent.email);
  await page.getByLabel("Password").fill("fictional-form-test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "View phase timings" }).click();
  await expect(page).toHaveURL(review);
  await page.getByText("Timing and credits").click();
  await expect(page.getByText("Fresh sign-in · 2.50s")).toBeVisible();
  expect(starts).toBe(1);
});

test("Cloud lists tasks and opens approvals from the sidebar", async ({ page }) => {
  const now = new Date().toISOString();
  await page.route(origin + "/v1/browser/cloud**", route => {
    const status = new URL(route.request().url()).searchParams.get("status");
    const items = status === "finished" ? [] : [{ ...job, task: "signup", createdAt: now }];
    return route.fulfill({json: {
      items, active: 1, queued: 0, running: 0, pending: 1,
      total: items.length, page: 1, size: 20,
    }});
  });
  await page.route(origin + "/v1/browser/" + id, route =>
    route.fulfill({json: { ...job, task: "signup", createdAt: now }}));
  await page.goto("/workspace?view=Overview");
  await page.getByRole("link", {name: "Cloud", exact: true}).click();
  await expect(page.getByRole("heading", {name: "Cloud"})).toBeVisible();
  await expect(page.locator(".cloud-task")).toContainText("Needs approval");
  await page.getByRole("button", {name: "Finished"}).click();
  await expect(page.getByText("No finished tasks.")).toBeVisible();
  await page.getByRole("button", {name: "Active"}).click();
  const site = page.getByRole("link", { name: "Open example.test in a new tab" });
  await expect(site).toHaveAttribute("href", job.target);
  await expect(site).toHaveAttribute("target", "_blank");
  await expect(page.locator(".cloud-task img")).toHaveCount(0);
  await page.getByRole("link", { name: /Sign up for example.test/ }).click();
  await expect(page.getByText(/If the site requires verification/)).toBeVisible();
  await expect(page.getByRole("button", {name: "Resume"})).toHaveCount(0);
  await expect(page.getByRole("checkbox")).not.toBeChecked();
});

test("Billing links Cloud, Usage charts current and historical credits without provider costs", async ({page}) => {
  await page.clock.setFixedTime(new Date("2026-12-15T00:00:00Z"));
  let linked = false;
  await page.route(origin + "/v1/browser/usage**", route => {
    const month = new URL(route.request().url()).searchParams.get("month");
    expect([null, "2026-11"]).toContain(month);
    return route.fulfill({ json: {
      plan: linked ? "active" : "unlinked",
      from: month ? "2026-11-01T00:00:00Z" : "2026-12-01T00:00:00Z",
      until: month ? "2026-12-01T00:00:00Z" : "2027-01-01T00:00:00Z",
      started: 2, succeeded: 1, failed: 1, cancelled: 0, sessions: 2, modelCalls: 4,
      creditsIncluded: linked ? 200 : null, creditsUsed: month ? 6 : 4,
      creditsRemaining: linked && !month ? 196 : null, pending: !month,
      daily: [{ date: month ? "2026-11-02" : "2026-12-01", credits: month ? 6 : 4 }],
      cardLast4: linked ? "0175" : null, cancelAtPeriodEnd: false, nextPaymentAt: linked ? "2027-01-08T12:00:00Z" : null,
      manageUrl: linked ? "https://whop.com/orders/fixture/" : null,
    }});
  });
  await page.route(origin + "/v1/browser/subscription", route => {
    linked = true;
    return route.fulfill({json: {active: true, linked: true}});
  });
  await page.goto("/workspace?view=Overview");
  await page.getByRole("link", {name: "Billing", exact: true}).click();
  await expect(page.getByRole("heading", {name: "Billing", exact: true})).toBeVisible();
  await expect(page.getByRole("heading", {name: "Overview", exact: true})).toHaveCount(0);
  await expect(page.getByText("$9", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Check subscription"}).click();
  await expect(page.getByText("Cloud · Active")).toBeVisible();
  await expect(page.getByText("Renews on")).toBeVisible();
  await expect(page.locator(".plan-details")).toContainText("2027");
  for (const name of readdirSync("apps/web/dist/client/assets").filter(n => /^(styles|workspace|browser|collections)-.+\.css$/.test(n)))
    await page.addStyleTag({path: "apps/web/dist/client/assets/" + name});
  await expect(page.getByText("Card ending in 0175")).toBeVisible();
  if(process.env.EACHID_UI_PREVIEWS) await page.screenshot({path:process.env.EACHID_UI_PREVIEWS+"/billing.png"});
  await expect(page.getByRole("link", {name: "Manage subscription"}))
    .toHaveAttribute("href", "https://whop.com/orders/fixture/");
  await page.getByRole("link", {name: "Usage", exact: true}).click();
  await expect(page.getByRole("heading", {name: "Usage", exact: true})).toBeVisible();
  await expect(page.getByRole("heading", {name: "Overview", exact: true})).toHaveCount(0);
  await expect(page.getByText("196 credits left")).toBeVisible();
  await expect(page.getByText("Credits pending", {exact: true})).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "4");
  const usage = page.getByRole("region", { name: "Monthly Cloud usage" });
  await expect(usage).not.toContainText("$");
  const bars = usage.getByRole("figure").getByRole("button");
  await expect(bars).toHaveCount(31);
  await expect(bars.first()).toHaveAccessibleName(/4 credits/);
  await bars.first().press("ArrowRight");
  await expect(bars.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(bars.nth(1)).toHaveAccessibleName(/0 credits/);
  await page.getByRole("button", {name: "Previous month"}).click();
  await expect(bars).toHaveCount(30);
  await expect(bars.nth(1)).toHaveAccessibleName(/6 credits/);
  await expect(usage).toContainText("6 credits used");
  await expect(usage).not.toContainText("Resets");
  await page.getByRole("button", {name: "Next month"}).click();
  await expect(page.getByText("196 credits left")).toBeVisible();
  await expect(page.getByRole("button", {name: "Next month"})).toBeDisabled();
});

test("Cloud notices clear on mark all as read and only newer results appear after reload", async ({page}) => {
  const now = new Date().toISOString();
  const finished = {id, target: job.target, task: "signup", status: "success", endedAt: now};
  const items = [
    {...finished, id: crypto.randomUUID(), endedAt: new Date(Date.parse(now) - 1000).toISOString()},
    {...finished, id: crypto.randomUUID(), endedAt: new Date(Date.parse(now) - 2000).toISOString()},
  ];
  await page.route(origin + "/v1/browser/notifications", route =>
    route.fulfill({json: {items}}));
  await page.route(origin + "/v1/browser/" + id, route =>
    route.fulfill({json: { ...job, ...finished, credentialSaved: true, phase: "complete" }}));
  await page.goto("/workspace?view=Cloud");
  await page.getByRole("button", {name: "Cloud notifications, 2 unread"}).click();
  const popup = page.locator(".cloud-alerts");
  await expect(popup.getByRole("link")).toHaveCount(2);
  await expect(page.locator(".cloud-alerts .ws-card-heading + .cloud-alert-actions"))
    .toContainText("Mark all as read");
  await expect(page.locator(".cloud-alert-actions button").last()).toHaveText("Mark all as read");
  await page.getByRole("button", {name: "Mark all as read"}).click();
  await expect(popup.getByRole("link")).toHaveCount(0);
  await expect(popup.getByText("No unread notifications.")).toBeVisible();
  await expect(popup.getByRole("button", {name: "Mark all as read"})).toBeDisabled();
  await page.reload();
  await page.getByRole("button", {name: "Cloud notifications, 0 unread"}).click();
  await expect(popup.getByText("No unread notifications.")).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  for (const item of items) expect(stored).not.toContain(item.id);
  items.unshift(finished);
  await page.reload();
  await page.getByRole("button", {name: "Cloud notifications, 1 unread"}).click();
  await expect(popup.getByRole("link")).toHaveCount(1);
  await page.getByRole("link", {name: /Sign up for example.test · Succeeded/}).click();
  await expect(page.getByText("Login saved to Vault.")).toBeVisible();
});

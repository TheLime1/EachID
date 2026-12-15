import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const origin = "http://127.0.0.1:3000";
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
  meter: { version: "fixture", calls: [], sessions: [] },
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

test("Forward allows color changes and manual address mapping without icon changes", async ({ page }) => {
  const destination = "demo.forward@eachid.email";
  const mailbox = { ...agent, name: "Forward", email: destination, isForwarding: true };
  await page.route(origin + "/v1/identities**", (route) =>
    route.fulfill({ json: { items: [mailbox], total: 1 } }),
  );
  let sources: { email: string; services: string[]; provider: string }[] = [];
  await page.route(origin + "/v1/forwarding**", (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      expect(req.postDataJSON()).toEqual({ email: "original@example.test", services: ["site.test", "another.test"] });
      sources = [{ ...req.postDataJSON(), provider: "manual" }];
      return route.fulfill({ json: sources[0] });
    }
    if (req.method() === "DELETE") {
      expect(req.postDataJSON()).toEqual({ email: "original@example.test" });
      sources = [];
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { destination, sources, outlookEnabled: false } });
  });
  await page.goto("/workspace?view=Agents");
  await expect(page.getByLabel("Change color for Forward")).toBeVisible();
  await expect(page.getByLabel("Change icon for Forward")).toHaveCount(0);
  await page.getByRole("link", { name: "Manage forwarding" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(destination);
  await expect(dialog.getByLabel("Mail provider").locator("option")).toHaveCount(6);
  await expect(dialog.getByRole("button", { name: "Connect Outlook" })).toHaveCount(0);
  await dialog.getByText("Add address").click();
  await dialog.getByLabel("Login email").fill("original@example.test");
  await dialog.getByLabel("Websites").fill("site.test, another.test");
  await dialog.getByText("Save address").click();
  await expect(dialog.locator(".forward-source")).toContainText("site.test, another.test");
  await dialog.getByRole("button", { name: "Remove" }).click();
  await dialog.getByRole("button", { name: "Remove address" }).click();
  await expect(dialog.getByText("Add address")).toBeVisible();
  await expect(dialog.locator(".forward-source")).toHaveCount(0);
});

test("Forwarding settings fit a mobile screen with multiple long addresses", async ({ page }) => {
  await page.setViewportSize({width: 375, height: 760});
  const destination = "user".repeat(9) + ".forward@eachid.email";
  const sources = Array.from({length: 10}, (_, i) => ({
    email: "original".repeat(6) + i + "@example.test", provider: "manual", services: ["demo.example.test"],
  }));
  await page.route(origin + "/v1/forwarding", route =>
    route.fulfill({ json: {destination, sources, outlookEnabled: true} }));
  await page.goto("/workspace?view=Agents&forwarding=setup");
  for (const name of readdirSync("apps/web/dist/client/assets").filter(n => /^(styles|workspace|collections)-.+\.css$/.test(n)))
    await page.addStyleTag({path: "apps/web/dist/client/assets/" + name});
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Connect Outlook" })).toBeVisible();
  await expect(dialog.locator(".forward-source")).toHaveCount(10);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.EACHID_UI_PREVIEWS)
    await page.screenshot({ path: process.env.EACHID_UI_PREVIEWS + "/forwarding.png" });
  await dialog.getByRole("button", { name: "Edit" }).last().click();
  await expect(dialog.getByLabel("Login email")).toHaveValue(sources[9].email);
});

test("Outlook returns require same-tab state and remove the fragment before the app opens", async ({ page }) => {
  const state = "eachid-outlook-" + "a".repeat(43);
  const params = new URLSearchParams({ state, response_mode: "fragment", redirect_uri: origin + "/workspace" });
  const url = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?" + params;
  const callback = origin + "/workspace#code=fixture&state=" + state;
  let finishes = 0;
  await page.route(origin + "/v1/forwarding**", (route) => {
    const req = route.request();
    if (req.url().endsWith("/start")) {
      expect(req.postDataJSON()).toEqual({});
      return route.fulfill({ json: { url } });
    }
    if (req.url().endsWith("/finish")) {
      expect(req.postDataJSON()).toEqual({ state, code: "fixture" });
      finishes++;
      return route.fulfill({ json: { email: "demo@outlook.com", connected: true } });
    }
    return route.fulfill({ json: { destination: "demo.forward@eachid.email", sources: [], outlookEnabled: true } });
  });
  // A new page navigation re-enters the workspace fixture instead of following
  // an HTTP redirect to the real preview server outside Playwright's route.
  await page.route("https://login.microsoftonline.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(callback)})</script>` }),
  );
  await page.goto(callback);
  await expect(page.getByRole("alert")).toContainText("no matching Microsoft request");
  expect(finishes).toBe(0);
  await page.getByRole("button", { name: "Connect Outlook" }).click();
  await expect.poll(() => finishes).toBe(1);
  await expect(page).toHaveURL(origin + "/workspace?view=Agents&forwarding=setup");
  expect(await page.evaluate(() => sessionStorage.getItem("eachid.outlook.state"))).toBeNull();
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
  await page.route(origin + "/v1/vault**", (route) => {
    switch (route.request().method()) {
      case "POST":
        linked = true;
        return route.fulfill({ json: login, status: 201 });
      case "DELETE":
        linked = false;
        return route.fulfill({ status: 204 });
      default:
        return route.fulfill({
          json: { items: linked ? [login] : [], total: Number(linked) },
        });
    }
  });
  await page.goto("/workspace?view=Vault");
  const open = page.getByRole("button", { name: "New login" });
  const choice = page.getByRole("button", { name: /Research/ });
  async function showChoices() {
    await page.getByLabel("App name or website").fill("Demo");
    await page.getByRole("button", { name: "Mailbox", exact: true }).click();
  }
  await open.click();
  await showChoices();
  await choice.click();
  await page
    .getByLabel("Password", { exact: true })
    .fill("fictional-form-test");
  await page.getByRole("button", { name: "Save login" }).click();
  await expect(page.locator(".vault-row")).toHaveCount(1);
  await showChoices();
  await expect(choice).toContainText("already linked");
  await expect(choice).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close editor" }).click();
  await page.getByRole("button", { name: "Remove Demo from Vault" }).click();
  await page.getByRole("button", { name: "Remove permanently" }).click();
  await expect(page.locator(".vault-row")).toHaveCount(0);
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
    await expect(form).toContainText("browser hosted by Browser Use");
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
  }
});

test("Cloud charges refresh until settled or timed out, with a manual retry", async ({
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
        meter: {
          ...job.meter,
          sessions: [
            {
              phase: "signup",
              browser: 0.01,
              proxy: pending ? 0 : 0.02,
              mb: 0,
              pending,
            },
          ],
        },
      },
    });
  });
  await page.goto(review);
  await expect(page.getByText(/Deleted mailbox/)).toBeVisible();
  const refresh = page.getByRole("button", { name: "Refresh charges" });
  await page.getByText("Timing and costs").click();
  await expect(page.getByText(/Charges pending/)).toBeVisible();
  pending = false;
  await page.clock.fastForward(60_000);
  await expect(page.getByText("Recorded spend $0.030000")).toBeVisible();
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
  await page.goto("/benchmark?id=" + id);
  await page.getByLabel("Email", { exact: true }).fill(agent.email);
  await page.getByLabel("Password").fill("fictional-form-test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "View phase timings" }).click();
  await expect(page).toHaveURL(review);
  await page.getByText("Timing and costs").click();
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
  await page.locator(".cloud-task").click();
  await expect(page.getByText(/If the site requires verification/)).toBeVisible();
  await expect(page.getByRole("button", {name: "Resume"})).toHaveCount(0);
  await expect(page.getByRole("checkbox")).not.toBeChecked();
});

test("billing displays current metered usage and refreshes after subscription linking", async ({page}) => {
  let linked = false;
  await page.route(origin + "/v1/browser/usage", route => route.fulfill({json: {
    plan: linked ? "active" : "unlinked", from: "2026-12-01T00:00:00Z",
    until: "2027-01-01T00:00:00Z", started: 2, succeeded: 1, failed: 1, cancelled: 0,
    creditsIncluded: linked ? 200 : null, creditsUsed: 4, creditsRemaining: linked ? 196 : null,
    sessions: 2, modelCalls: 4, proxyMb: 1.25, model: 0.01, proxy: 0.005, browser: 0.02,
    total: 0.035, pending: true,
  }}));
  await page.route(origin + "/v1/browser/subscription", route => {
    linked = true;
    return route.fulfill({json: {active: true, linked: true}});
  });
  await page.goto("/workspace?view=Overview");
  await page.getByRole("link", {name: "Billing and usage"}).click();
  await expect(page.getByText("$0.035000")).toBeVisible();
  await expect(page.getByText("Charges pending")).toBeVisible();
  await expect(page.getByText("Proxy · 1.25 MB")).toBeVisible();
  await page.getByRole("button", {name: "Check subscription"}).click();
  await expect(page.getByText("Cloud · Active")).toBeVisible();
  await expect(page.getByText("196 credits left")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "4");
  await expect(page.getByRole("link", {name: "Manage on Whop"})).toBeVisible();
});

test("Cloud notices retain a read timestamp and open a saved login result", async ({page}) => {
  const now = new Date().toISOString();
  const finished = {id, task: "signup", status: "success", endedAt: now};
  await page.route(origin + "/v1/browser/notifications", route =>
    route.fulfill({json: {items: [finished]}}));
  await page.route(origin + "/v1/browser/" + id, route =>
    route.fulfill({json: { ...job, ...finished, credentialSaved: true, phase: "complete" }}));
  await page.goto("/workspace?view=Cloud");
  await page.getByRole("button", {name: "Cloud notifications, 1 unread"}).click();
  await page.getByRole("button", {name: "Mark all as read"}).click();
  await page.getByRole("link", {name: /Sign up · Succeeded/}).click();
  await expect(page.getByText("Login saved to Vault.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", {name: "Cloud notifications, 0 unread"})).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(id);
});

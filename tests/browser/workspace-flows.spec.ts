import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";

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

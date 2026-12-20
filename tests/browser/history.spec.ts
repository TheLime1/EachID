import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("rename keeps the address, History finds MCP events and webhooks can target one or all mailboxes", async ({ page }) => {
  const origin = "http://127.0.0.1:3000";
  const bundle = execFileSync("bun", ["tests/fixtures/workspace-bundle.ts"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const assets = "apps/web/dist/client/assets/";
  const css = readdirSync(assets)
    .filter(file => /^(styles|workspace|collections|browser)-.+\.css$/.test(file))
    .map(file => readFileSync(assets + file, "utf8")).join("\n");
  const id = "0778376e-f085-4fd0-89c5-46eb60594b0a";
  const email = "research.workspace-agent-inbox@long-domain-name.example.test";
  const inbox = { id, email, agent: "Research", name: "Research", color: "lime", icon: "bot" };
  const events = [
    { id: "e1", action: "get_otp", success: true, email, clientId: "https://example.test/mcp/client.json", createdAt: new Date().toISOString() },
    { id: "e2", action: "update_agent", success: true, email, clientId: null, createdAt: new Date().toISOString() },
    { id: "e4", action: "create_agent", success: true, email, clientId: null, createdAt: new Date().toISOString() },
    { id: "e3", action: "save_account", success: false, email, clientId: "demo", createdAt: new Date().toISOString() },
  ];
  for (let index=0;index<7;index++) events.push({...events[1], id:"event-"+index,action:"wait_for_email"});
  const keySecret = "fixture-key-value";
  let firstCreation = true;
  let hasKey = false;
  const hooks: Array<{ id: string; host: string; identityId?: string; email: string | null; last: null }> = [];
  const tests: string[] = [];
  const changes: object[] = [];
  const creates: object[] = [];
  const secret = "one-time-fixture-" + "s".repeat(34);
  await page.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const json = (data: unknown) => route.fulfill({ json: data });
    if (url.origin !== origin) return route.abort();
    if (path === "/workspace") return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>' + css + '</style><div id="root"></div><script type="module" src="/fixture.js"></script>',
    });
    if (path === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (/^\/assets\/[\w.-]+\.woff2$/.test(path)) return route.fulfill({ path: "apps/web/dist/client" + path });
    if (path === "/v1/inbox-prefix") return json({ prefix: "research" });
    if (path === "/v1/browser/notifications") return json({ items: [] });
    if (path === "/v1/domains") return json([]);
    if (path === "/v1/messages") return json({ items: [], total: 0 });
    if (path === "/v1/identities") return json({ items: [inbox], total: 1 });
    if (path === "/v1/identities/" + id) {
      expect(req.method()).toBe("PATCH");
      changes.push(req.postDataJSON());
      Object.assign(inbox, req.postDataJSON());
      return json(inbox);
    }
    if (path === "/v1/history") {
      const items = events.filter(e => e.action.includes(url.searchParams.get("q") ?? ""));
      const size = Number(url.searchParams.get("size"));
      const start = (Number(url.searchParams.get("page")) - 1) * size;
      return json({ items:items.slice(start,start+size), total:items.length });
    }
    if (path === "/workspace/keys") {
      expect(req.headers()["x-eachid-dashboard"]).toBeUndefined();
      if (req.method() === "POST") {
        expect(req.postDataJSON()).toEqual({ name:"QA host", days:7, reveal:true, save:false });
        if (firstCreation) {
          firstCreation = false;
          return route.fulfill({status:409, json:{error:"Too many keys"}});
        }
        hasKey = true;
        return json({token:keySecret});
      }
      return json(hasKey ? [{id:"qa",name:"QA host",suffix:"1234",reveal:true,save:false,expiresAt:"2027-01-01T00:00:00Z"}] : []);
    }
    if (path === "/workspace/keys/qa" && req.method() === "DELETE") {
      hasKey = false;
      return route.fulfill({status:204});
    }
    if (path === "/v1/webhooks") {
      if (req.method() === "GET") return json(hooks);
      expect(req.method()).toBe("POST");
      const data = req.postDataJSON();
      creates.push(data);
      const hook = {
        id: "hook-" + creates.length, host: new URL(data.url).hostname,
        identityId: data.identityId, email: data.identityId ? email : null, last: null,
      };
      hooks.push(hook);
      return json({ ...hook, secret });
    }
    if (/^\/v1\/webhooks\/hook-\d+\/test$/.test(path)) {
      expect(req.method()).toBe("POST");
      expect(req.postData()).toBeNull();
      tests.push(path);
      if (tests.length === 1) return json({ id: "delivery-1", delivered: true });
      return route.fulfill({ status: 429, json: { error: "Wait 15 seconds between webhook tests in this workspace." } });
    }
    if (path === "/v1/webhooks/hook-1") {
      expect(req.method()).toBe("DELETE");
      hooks.shift();
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });

  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  };
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(origin + "/workspace?view=Agents");
  await page.getByRole("button", { name: "Rename Research" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit mailbox display name" });
  await expect(dialog).toContainText(email);
  await expect(dialog).toContainText("is permanent");
  await expect(dialog.locator("input")).toHaveCount(1);
  await expect(dialog.locator("input")).toHaveAttribute("name", "name");
  await expect(dialog).toBeInViewport({ ratio: 0.99 });
  await fits();
  await dialog.getByRole("textbox").fill("  Research lab  ");
  await dialog.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("button", { name: "Rename Research lab" })).toBeVisible();
  expect(changes).toEqual([{ name: "Research lab", agent: "Research lab" }]);
  const agent = page.locator(".agent-row");
  await expect(agent).toContainText(email);
  await expect(agent.getByRole("button", { name: /delete|remove/i })).toHaveCount(0);
  await fits();

  await page.getByRole("link", { name: "History", exact: true }).click();
  const list = page.locator("article.history-line");
  await expect(list).toHaveCount(10);
  await expect(list.first()).toContainText("MCP / https://example.test/mcp/client.json");
  await expect(list.nth(1)).toContainText("Update mailbox");
  await expect(list.nth(2)).toContainText("Create mailbox");
  await expect(list.nth(3)).toContainText("Failed");
  const search = page.getByRole("searchbox", { name: "Search history" });
  await search.fill("otp");
  await expect(list).toHaveCount(1);
  await expect(list).toContainText(email);
  await search.fill("missing");
  await expect(page.getByText("No matching activity.")).toBeVisible();
  await search.fill("");
  await expect(list).toHaveCount(10);
  await page.getByRole("button",{name:"Next page"}).click();
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("wait for email");
  await page.getByRole("button",{name:"Previous page"}).click();
  await expect(list).toHaveCount(10);
  await fits();

  await expect(page.getByRole("button", { name: "Webhooks" })).toHaveCount(0);
  await page.getByRole("link", { name: "API & Webhooks" }).click();
  await expect(page.getByRole("heading", {name:"Vault API keys"})).toBeVisible();
  await expect(page.getByText("No API keys yet")).toBeVisible();
  await expect(page.getByText("No webhooks yet")).toBeVisible();
  const preview = async (name: string) => {
    if (process.env.EACHID_UI_PREVIEWS) await page.screenshot({path:process.env.EACHID_UI_PREVIEWS+"/"+name+".png",fullPage:!["keys","hook"].includes(name)});
  };
  await preview("empty-mobile");
  await page.emulateMedia({reducedMotion:"reduce"});
  for (const [width, height] of [[320, 640], [768, 1024], [812, 375]]) {
    await page.setViewportSize({width, height});
    await fits();
  }
  await page.setViewportSize({width:1366,height:840});
  await preview("empty");
  await page.setViewportSize({width:375,height:812});
  await page.getByRole("button", {name:"New key"}).click();
  await expect(page.getByLabel(/Read encrypted logins/)).not.toBeChecked();
  await expect(page.getByLabel("Save new logins")).not.toBeChecked();
  await page.getByLabel("Save new logins").check();
  await page.getByRole("button", { name: "Use local Codex settings" }).click();
  await expect(page.getByLabel("Key name")).toHaveValue("Codex on this PC");
  await expect(page.getByLabel("Expires in")).toHaveValue("90");
  await expect(page.getByLabel(/Read encrypted logins/)).toBeChecked();
  await expect(page.getByLabel("Save new logins")).not.toBeChecked();
  await page.getByLabel("Key name").fill("QA host");
  await page.getByLabel("Expires in").selectOption("7");
  await page.getByLabel(/Read encrypted logins/).check();
  await preview("keys");
  await fits();
  await page.getByRole("button", {name:"Create key"}).click();
  await expect(page.getByRole("alert")).toContainText("Revoke an active key");
  await expect(page.getByLabel("Key name")).toHaveValue("QA host");
  await page.getByRole("button", {name:"Create key"}).click();
  await expect(page.getByRole("dialog").getByRole("code")).toHaveText(keySecret);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog").getByRole("code")).toHaveText(keySecret);
  await page.getByRole("button", {name:"I saved it"}).click();
  await expect(page.getByText(keySecret)).toHaveCount(0);
  await expect(page.getByText("QA host")).toBeVisible();
  await expect(page.getByText("List logins · Read encrypted logins")).toBeVisible();
  await page.getByRole("button", {name:"New webhook"}).click();
  const endpoint = page.getByLabel("Endpoint");
  const url = "https://notify.example.test/mail";
  await endpoint.fill(url);
  await page.getByRole("button", { name: "Webhook mailbox" }).click();
  await page.getByRole("button", { name: /Research lab.*research\.workspace/ }).click();
  await preview("hook");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByRole("dialog").getByRole("code")).toHaveText(secret);
  await fits();
  expect(creates).toEqual([{ url, identityId: id }]);
  await page.getByRole("button", { name: "I saved it" }).click();
  await expect(page.getByText(secret)).toHaveCount(0);
  const destination = page.getByRole("article").filter({ hasText: "notify.example.test" });
  await expect(destination).toContainText(email);
  await destination.getByRole("button", { name: "Send test" }).click();
  await expect(destination.getByRole("status")).toContainText("Test delivered");
  await expect(destination).toContainText("Waiting for mail");
  await preview("rows-mobile");
  await page.setViewportSize({width:1366,height:840});
  await preview("rows");
  await page.setViewportSize({width:375,height:812});
  await page.getByRole("button", {name:"Revoke"}).click();
  await expect(page.getByRole("alertdialog")).toContainText("QA host");
  await page.getByRole("button", {name:"Confirm revoke"}).click();
  await expect(page.getByText("QA host")).toHaveCount(0);
  await fits();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(hooks).toHaveLength(1);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await fits();
  await page.getByRole("button", { name: "Confirm removal" }).click();
  await expect(page.getByText("notify.example.test")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.getByRole("button", {name:"New webhook"}).click();
  await expect(page.getByRole("button", { name: "Webhook mailbox" })).toContainText("All mailboxes");
  await endpoint.fill(url);
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByRole("dialog").getByRole("code")).toHaveText(secret);
  expect(creates).toEqual([{ url, identityId: id }, { url }]);
  await page.getByRole("button", { name: "I saved it" }).click();
  await expect(destination).toContainText("All mailboxes");
  await expect(destination).toContainText("Waiting for mail");
  await destination.getByRole("button", { name: "Send test" }).click();
  await expect(destination.getByRole("alert")).toContainText("Wait 15 seconds");
  await expect(destination.getByRole("status")).toHaveCount(0);
  expect(tests).toEqual(["/v1/webhooks/hook-1/test", "/v1/webhooks/hook-2/test"]);
  await fits();
});

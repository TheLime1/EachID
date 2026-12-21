import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { codexConfig, codexLogin, containsInternalDetails } from "../public-docs";

interface SearchTool {
  name: string;
  execute(input: { query: string }): Promise<unknown>;
}

test("published skill digest matches the downloadable artifact", async ({
  request,
}) => {
  const index = await request.get("/.well-known/agent-skills/index.json");
  expect(index.ok()).toBe(true);
  const { skills } = await index.json();
  const release = await (await request.get("/.well-known/agent-skills/versions.json")).json();
  expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(skills.map((item: { name: string }) => item.name)).toEqual(["eachid", "eachid-accounts"]);
  const card = await (await request.get("/.well-known/mcp/server-card.json")).json();
  const combined = await (await request.get("/llms-full.txt")).text();
  for (const skill of skills) {
    const artifact = await request.get(skill.url);
    expect(artifact.ok()).toBe(true);
    expect(skill.digest).toBe("sha256:" + createHash("sha256").update(await artifact.body()).digest("hex"));
    expect(release.skills).toContainEqual(expect.objectContaining({name: skill.name, digest: skill.digest}));
    const text = await artifact.text();
    expect(text).toContain("name: " + skill.name);
    expect(text).toContain('version: "' + release.version + '"');
    expect(text).toContain("skill_versions");
    expect(text).toContain("description: " + skill.description);
    expect(containsInternalDetails(text)).toBe(false);
    expect(combined).toContain(text.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "").trim());
    expect(card.resources).toContainEqual(expect.objectContaining({ uri: "https://eachid.dev" + skill.url }));
  }
});

test("public guides and discovery downloads contain only customer material", async ({
  request,
}) => {
  for (const path of [
    "/docs", "/developer.md", "/docs/api", "/api.md", "/auth.md", "/index.md", "/benchmark.md",
    "/llms.txt", "/llms-full.txt", "/openapi.json", "/.well-known/ard.json",
    "/.well-known/ai-catalog.json", "/.well-known/agent-card.json",
    "/.well-known/agent-skills/index.json", "/.well-known/agent-skills/eachid/SKILL.md",
    "/.well-known/mcp/server-card.json", "/blog/connect-codex-to-eachid",
  ]) {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    const content = await response.text();
    expect(containsInternalDetails(content), path).toBe(false);
    expect(content, path).not.toMatch(/codex mcp add|--oauth-resource|oauth_resource\s*=/i);
  }
});

test("the compatibility link shows both rows of clients and opens the MCP guide", async ({ page }) => {
  await page.goto("/");
  const clients = page.getByRole("link", { name: /Connect Claude, Codex, ChatGPT.*via MCP/ });
  await expect(clients.locator(".hero-primary-clients [data-integration]")).toHaveText([
    "Claude", "Codex", "ChatGPT", "MCP",
  ]);
  const extra = clients.locator(".hero-more-clients");
  await expect(extra).toHaveText("and more");
  await expect(extra.locator("[data-integration]")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Explore platform" })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[1280, 720], [1180, 620], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const rect = await clients.boundingBox();
    const copy = await page.locator(".hero-copy p").boundingBox();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
    expect(rect!.y).toBeGreaterThan(copy!.y + copy!.height);
    const primary = await clients.locator(".hero-primary-clients").boundingBox();
    const icons = await extra.boundingBox();
    expect(icons!.y).toBeGreaterThan(primary!.y + primary!.height);
    if (width <= 540) {
      expect(icons!.x + icons!.width / 2).toBeCloseTo(width / 2, 0);
      const centers = await clients.locator(".hero-primary-clients [data-integration]").evaluateAll(
        nodes => nodes.map(node => {
          const { x, width } = node.getBoundingClientRect();
          return x + width / 2;
        }),
      );
      const step = (centers[3] - centers[0]) / 3;
      centers.forEach((x, i) => expect(Math.abs(x - centers[0] - i * step)).toBeLessThan(1));
    } else {
      expect(icons!.width).toBeLessThan(112);
      expect(primary!.x + primary!.width - icons!.x - icons!.width).toBeCloseTo(4);
    }
  }
  await clients.click();
  await expect(page).toHaveURL(/\/docs#workspace-mcp$/);
  await expect(page.locator("#workspace-mcp [data-integration]")).toHaveText("MCP");
  await expect.poll(async () => {
    const heading = await page.locator("#workspace-mcp").boundingBox();
    const bar = await page.locator(".guide-outline").boundingBox();
    return heading!.y - bar!.y - bar!.height;
  }).toBeGreaterThanOrEqual(0);
  await expect(page.locator(".guide-text [data-integration=ChatGPT]")).toBeVisible();
  await expect(page.locator("pre [data-integration]")).toHaveCount(0);
});

test("one copy action connects agents to the same server advertised by the skill", async ({
  page,
  request,
}) => {
  const skillPath = "/.well-known/agent-skills/eachid/SKILL.md";
  const skill = await (await request.get(skillPath)).text();
  const card = await (
    await request.get("/.well-known/mcp/server-card.json")
  ).json();
  expect(skill).toContain(card.transport.endpoint);
  expect(skill.replaceAll("\r\n", "\n")).toContain(codexConfig);
  expect(skill.match(/^codex mcp .*$/gm)).toEqual([codexLogin]);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(page.locator('meta[name="agent:mcp"]')).toHaveAttribute(
    "content",
    card.transport.endpoint,
  );
  const setup = page.getByRole("button", { name: "Copy agent setup" });
  await expect(setup).toBeVisible();
  await setup.click();
  await expect(
    page.getByRole("button", { name: "Copy agent setup" }),
  ).toHaveText("Paste into your agent");
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain(card.transport.endpoint);
  const download = prompt.match(/https:\/\/\S+\/SKILL\.md/)?.[0];
  expect(download).toBe("https://eachid.dev" + skillPath);
  const downloaded = await request.get(new URL(download!).pathname);
  expect(await downloaded.text()).toBe(skill);
  expect(prompt).toContain("list_identities with page 1 and verifySetup=true");
  expect(prompt).toContain("check all six permissions");
  expect(prompt.indexOf("verifySetup=true")).toBeLessThan(prompt.indexOf("browser approval"));
  expect(prompt).toMatch(/after approval,.*(reload|fresh connection).*once/i);
  for (const scope of ["inboxes:read", "mail:read", "inboxes:write", "domains:write", "vault:save", "vault:read"])
    expect(prompt).toContain(scope);
  expect(prompt).toContain("read_saved_login with the exact service");
  expect(prompt).toContain("credentialId");
  expect(prompt).toContain("Do not read messages or passwords");
  expect(prompt).toContain("Never ask me to paste an API token into chat");
  expect(prompt).toContain("Default to Local unless I request EachID Cloud");
  expect(prompt).not.toMatch(/birth[ -]?date|birthday|1990|2005/i);
  expect(prompt).toContain("Preserve local edits");
  expect(prompt).not.toMatch(/skill_versions|versions\.json|sha-?256/i);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(prompt).not.toContain("codex mcp login");
  await page.goto("/docs");
  await page.getByRole("button", { name: "Copy agent setup" }).click();
  await expect(page.getByText("Paste into your agent", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  await page.getByRole("button", { name: "Copy skill", exact: true }).click();
  await expect(page.getByText("Skill copied")).toBeVisible();
  expect(
    (await page.evaluate(() => navigator.clipboard.readText())).replaceAll(
      "\r\n",
      "\n",
    ),
  ).toBe(skill.replaceAll("\r\n", "\n"));
});

test("the setup prompt remains selectable when the clipboard is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/");
  await page.getByRole("button", { name: "Copy agent setup" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox")).toHaveValue(
    /https:\/\/api.eachid.dev\/mcp/,
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("WebMCP registers public documentation search on page load", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(document, "modelContext", {
      value: {
        registerTool(tool: SearchTool) {
          Object.assign(window, { [tool.name]: tool });
          return Promise.resolve();
        },
      },
    });
  });
  const response = {
    results: [
      {
        title: "Authentication",
        url: "https://eachid.dev/docs#authentication",
        text: "Sign in with Clerk.",
      },
    ],
  };
  let available = true;
  await page.route("**/.well-known/search?*", async (route) => {
    expect(new URL(route.request().url()).searchParams.get("q")).toBe(
      "sign in",
    );
    expect(route.request().headers().accept).toBe("text/markdown");
    if (!available) return route.fulfill({ status: 503, body: "Indexing" });
    await route.fulfill({
      contentType: "text/markdown; charset=utf-8",
      body: "# Sign in with Clerk",
    });
  });
  await page.route("**/docs/search?*", async (route) => {
    expect(route.request().headers().accept).toBe("application/json");
    await route.fulfill({ json: response });
  });
  await page.goto("/");
  await page.waitForFunction(
    () => "search_eachid_docs" in window && "get_eachid_setup" in window,
  );
  const setup = await page.evaluate(() =>
    (
      window as Window & { get_eachid_setup: SearchTool }
    ).get_eachid_setup.execute({ query: "" }),
  );
  expect(JSON.stringify(setup)).toContain("https://api.eachid.dev/mcp");
  const search = () =>
    page.evaluate(() => {
      const tool = (window as Window & { search_eachid_docs: SearchTool })
        .search_eachid_docs;
      return tool.execute({ query: " sign in " });
    });
  expect(await search()).toEqual({
    content: [{ type: "text", text: "# Sign in with Clerk" }],
  });
  available = false;
  expect(await search()).toEqual(response);
});

test("public pages link to readable content and the workspace opts out of indexing", async ({
  page,
  request,
}) => {
  for (const [path, alternate] of [
    ["/", "/index.md"],
    ["/docs", "/developer.md"],
    ["/docs/api", "/api.md"],
    ["/benchmark", "/benchmark.md"],
    ["/privacy", "/privacy.md"],
    ["/terms", "/terms.md"],
  ]) {
    await page.goto(path);
    await expect(
      page.locator('link[rel="alternate"][type="text/markdown"]'),
    ).toHaveAttribute("href", alternate);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://eachid.dev" + path,
    );
  }
  await page.goto("/workspace");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  const full = await (await request.get("/llms-full.txt")).text();
  expect(full).toContain("get_verification_link");
  expect(full).not.toMatch(/browser[ -]?use|cloudflare|clerk|gpt-6|luna|sentry|whop|posthog|railway|high reasoning/i);
  expect(full).toContain("https://eachid.dev/benchmark#try");
  const guide=await (await request.get("/developer.md")).text();
  expect(guide).toContain("wait_for_email");
  expect(guide).toContain("200 credits");
  expect(guide).not.toMatch(/\$[0-9]|provider costs|remember=true|view=Inventory/i);
  expect(guide.split("```").length%2).toBe(1);
  expect(full).toContain("contact@eachid.dev");
  expect(full).toContain("client.saveAccount");
  expect(full).not.toContain("client.unlockVault");
  expect(full).not.toMatch(/request_password_change|client\.reveal_accounts/);
  for (const name of ["benchmark","index","terms","privacy"]) {
    const md = await (await request.get("/" + name + ".md")).text();
    expect(md, name).not.toMatch(/\]\(https?:\/\/[^)]+\)[A-Za-z]|\[object Object\]|�|<script|\]\(\//);
    expect(md.match(/^# /gm), name).toHaveLength(1);
    if (name === "benchmark") expect(md.match(/Use EachID Accounts and my local browser/g)).toHaveLength(1);
    if (name === "privacy" || name === "terms") expect(md).toContain("mailto:contact@eachid.dev");
  }
  expect(await (await request.get("/auth.md")).text()).toMatch(/^# Auth\.md$/m);
});

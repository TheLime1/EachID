import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serverCard } from "@eachid/contracts/mcp";
import release from "../../skills/releases.json";

import { articlePath, blogDescription, posts, site } from "./blog-posts.ts";
import { articleMarkdown, blogMarkdown } from "./blog-markdown.ts";

function writeBlog(root: string) {
  const xml = (s: string) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const paths = ["/", "/pricing", "/benchmark", "/docs", "/auth.md", "/blog"];
  const urls = paths.map(
    (path) => "  <url><loc>" + site + path + "</loc></url>",
  );
  const items = [];
  mkdirSync(join(root, "blog"), { recursive: true });
  writeFileSync(join(root, "blog.md"), blogMarkdown());
  for (const post of posts) {
    const url = site + articlePath(post);
    writeFileSync(join(root, "blog", post.slug + ".md"), articleMarkdown(post));
    urls.push(
      "  <url><loc>" + url + "</loc><lastmod>" + post.date + "</lastmod></url>",
    );
    items.push(`    <item>
      <title>${xml(post.title)}</title>
      <link>${url}</link>
      <guid>${url}</guid>
      <description>${xml(post.summary)}</description>
      <pubDate>${new Date(post.date).toUTCString()}</pubDate>
    </item>`);
  }
  writeFileSync(
    join(root, "sitemap.xml"),
    declaration +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`,
  );
  writeFileSync(
    join(root, "rss.xml"),
    declaration +
      `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>EachID Blog</title>
    <link>${site}/blog</link>
    <atom:link href="${site}/rss.xml" rel="self" type="application/rss+xml"/>
    <description>${xml(blogDescription)}</description>
    <language>en</language>
${items.join("\n")}
  </channel>
</rss>
`,
  );
}

export function generateDiscoveryAssets() {
  const wellKnown = fileURLToPath(
    new URL("./public/.well-known/", import.meta.url),
  );
  const spec = JSON.parse(
    readFileSync(join(wellKnown, "../openapi.json"), "utf8"),
  );
  const reference = [
    "# " + spec.info.title,
    spec.info.description,
    "Base URL " + spec.servers[0].url,
    "[OpenAPI specification](https://eachid.dev/openapi.json) · [Developer guide](https://eachid.dev/developer.md)",
  ];
  for (const tag of spec.tags) {
    reference.push("## " + tag.name, tag.description);
    const operations = [];
    for (const path of Object.keys(spec.paths)) {
      for (const method of Object.keys(spec.paths[path])) {
        const op = spec.paths[path][method];
        if (op.tags?.includes(tag.name)) {
          operations.push(
            "- `" + method.toUpperCase() + " " + path + "` — " + op.summary,
          );
        }
      }
    }
    reference.push(operations.join("\n"));
  }
  writeFileSync(join(wellKnown, "../api.md"), reference.join("\n\n") + "\n");
  writeFileSync(
    join(wellKnown, "mcp/server-card.json"),
    JSON.stringify(serverCard, null, 2) + "\n",
  );
  const directory = join(wellKnown, "agent-skills");
  const published = ["eachid", "eachid-accounts"].map((name, i) => {
    const skill = readFileSync(new URL("../../skills/" + name + "/SKILL.md", import.meta.url));
    const markdown = skill.toString("utf8");
    const digest = "sha256:" + createHash("sha256").update(skill).digest("hex");
    const record = release.skills[i];
    if (record?.name !== name || record.topic !== (i ? "accounts" : "skill") ||
        record.digest !== digest || !markdown.startsWith(
          '---\nname: ' + name + '\nmetadata:\n  version: "' + release.version + '"\n'
        )) {
      throw new Error('Unreleased skill changes. Run bun skills/release.ts <version> "<summary>"');
    }
    const description = /^description: (.+)$/m.exec(markdown)?.[1]?.trim();
    if (!description || /^name: (.+)$/m.exec(markdown)?.[1]?.trim() !== name)
      throw new Error("Invalid skill frontmatter for " + name);
    mkdirSync(join(directory, name), { recursive: true });
    writeFileSync(join(directory, name, "SKILL.md"), skill);
    const entry = {
      name,
      type: "skill-md",
      description,
      url: "/.well-known/agent-skills/" + name + "/SKILL.md",
      digest,
    };
    return { entry, markdown };
  });
  writeFileSync(join(directory, "versions.json"), JSON.stringify(release, null, 2) + "\n");
  const index = {
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: published.map(({ entry }) => entry),
  };
  writeFileSync(
    join(directory, "index.json"),
    JSON.stringify(index, null, 2) + "\n",
  );
  writeBlog(join(wellKnown, ".."));
  const guides = [
    "index.md",
    "developer.md",
    "auth.md",
    "pricing.md",
    "benchmark.md",
    "blog.md",
  ].map((file) => readFileSync(join(wellKnown, "..", file), "utf8"));
  const combined = [...guides, ...published.map(({ markdown }) => markdown)]
    .map((content) =>
      content.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "").trim(),
    )
    .join("\n\n---\n\n");
  writeFileSync(join(wellKnown, "..", "llms-full.txt"), combined + "\n");
  copyFileSync(join(wellKnown, "ard.json"), join(wellKnown, "ai-catalog.json"));
}

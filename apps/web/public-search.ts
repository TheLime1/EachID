import { articlePath, posts } from "./blog-posts";
import { articleMarkdown } from "./blog-markdown";
import guide from "./public/developer.md" with { type: "text" };
import auth from "./public/auth.md" with { type: "text" };
import skill from "../../skills/eachid/SKILL.md" with { type: "text" };
import accounts from "../../skills/eachid-accounts/SKILL.md" with { type: "text" };
import card from "./public/.well-known/mcp/server-card.json";
import api from "./public/openapi.json";

// Bundle only public material. Queries never fetch a URL, inspect a cookie or reach a workspace.
const site = "https://eachid.dev";
const blacklist = new Set(
  "a an and are can do does for how i in is my of on the to what with".split(
    " ",
  ),
);
function terms(text: string) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
      (term) => !blacklist.has(term),
    ),
  );
}

function sections(title: string, path: string, markdown: string) {
  return markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "")
    .split(/\n(?=##? )/)
    .map((section) => ({
      title: section.match(/^## (.+)/)?.[1]?.trim() || title,
      url: site + path,
      text: section.trim(),
    }))
    .filter((row) => row.text.includes("\n"));
}

// The Worker build embeds the same generated pages it deploys. Standalone
// source tests can still search the authored guides before a site build.
declare const __PAGE_MARKDOWN__: Record<string, string>;
const pages = typeof __PAGE_MARKDOWN__ === "undefined" ? {} : __PAGE_MARKDOWN__;
const documents = [
  ...sections("EachID", "/index.md", pages["/index.md"] ?? ""),
  ...sections("Developer guide", "/developer.md", guide),
  ...sections("Authentication", "/auth.md", auth),
  ...sections("Benchmark", "/benchmark.md", pages["/benchmark.md"] ?? ""),
  ...sections("Pricing", "/pricing.md", pages["/pricing.md"] ?? ""),
  ...sections(
    "EachID skill",
    "/.well-known/agent-skills/eachid/SKILL.md",
    skill,
  ),
  ...sections(
    "EachID Accounts",
    "/.well-known/agent-skills/eachid-accounts/SKILL.md",
    accounts,
  ),
  ...posts.map((post) => ({
    title: post.title,
    url: site + articlePath(post),
    text: articleMarkdown(post),
  })),
  ...card.tools.map((tool) => ({
    title: tool.name,
    url: site + "/.well-known/mcp/server-card.json",
    text:
      tool.description +
      " Inputs: " +
      (Object.keys(tool.inputSchema.properties).join(", ") || "none") +
      ". Permission: " +
      (tool._meta?.["eachid.dev/scope"] ?? "public") +
      ".",
  })),
  ...Object.entries(api.paths).flatMap(([path, operations]) =>
    /^\/(?:v1|oauth)\//.test(path)
      ? Object.entries(operations).flatMap(([method, operation]) =>
          typeof operation.summary === "string"
            ? [
                {
                  title: method.toUpperCase() + " " + path,
                  url:
                    site +
                    "/openapi.json#/paths/" +
                    path.replaceAll("/", "~1") +
                    "/" +
                    method,
                  text: operation.summary,
                },
              ]
            : [],
        )
      : [],
  ),
];
const index = documents.map(({ title, text }) => ({
  heading: terms(title),
  body: terms(text),
}));

export function searchPublicDocs(query: string) {
  const tokens = [...terms(query)].slice(0, 20);
  const exact = query.toLowerCase().trim();
  return documents
    .map(({ title, url, text }, i) => {
      const { heading, body } = index[i];
      let score = exact && title.toLowerCase() === exact ? 100 : 0;
      for (const term of tokens) {
        if (heading.has(term)) score += 4;
        if (body.has(term)) score++;
      }
      return { title, url, text: text.slice(0, 1500), score };
    })
    .filter((hit) => hit.score > 0 || !exact)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ score, ...item }) => item);
}

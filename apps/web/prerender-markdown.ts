// Derive public Markdown from the same prerendered HTML served to readers.
// Docs already render from developer.md. Blog posts and the API have structured generators.
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { readFileSync, writeFileSync } from "node:fs";
import { benchmarkPrompt } from "./src/lib/benchmark";
type Node = DefaultTreeAdapterMap["node"];
const read = (file: string) => readFileSync(file, "utf8");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
function render(node: Node): string {
  if ("value" in node) return node.value;
  if (!("childNodes" in node)) return "";
  const children = () => node.childNodes.map(render).join("");
  if (!("tagName" in node)) return children();
  const attr = (key: string) => node.attrs.find((a) => a.name === key)?.value;
  const tag = node.tagName;
  if (
    ["style", "script", "form", "button", "img", "canvas", "noscript"].includes(
      tag,
    ) ||
    attr("aria-hidden") === "true" ||
    /\b(signup-demo|practice-card|sr-only|feature-art)\b/.test(
      attr("class") ?? "",
    )
  )
    return "";
  if (tag === "svg") return attr("aria-label") === "Included" ? "Included" : "";
  if (tag === "dialog") return pagePrompt(node);
  if (tag === "br") return " ";
  const content = children();
  const text = clean(content);
  if (tag === "nav")
    return "\n\n" + content.replace(/([^\s])\[/, "$1 [") + "\n\n";
  if (tag === "a" && attr("href")) {
    const href = new URL(attr("href")!, "https://eachid.dev/").href;
    if (content.includes("### "))
      return content.replace(/### ([^\n]+)/, "### [$1](" + href + ")");
    return "[" + (attr("aria-label") || text) + "](" + href + ")";
  }
  if (!text) return content;
  if (/^h[1-4]$/.test(tag) || tag === "summary")
    return (
      "\n\n" +
      "#".repeat(tag === "summary" ? 3 : Number(tag[1])) +
      " " +
      text +
      "\n\n"
    );
  if (tag === "caption") return "\n\n**" + text + "**\n\n";
  if (tag === "table") return "\n\n" + content.trim() + "\n\n";
  if (tag === "p") return "\n\n" + text + "\n\n";
  if (tag === "details" && attr("class") === "price-scope")
    return " (" + text.replace(/\.$/, "") + ")";
  if (tag === "li") return "\n- " + text;
  if (tag === "ul" || tag === "ol" || tag === "section" || tag === "nav")
    return "\n\n" + content.trim() + "\n\n";
  if (tag === "strong") return "**" + text + "** ";
  if (tag === "code") return "`" + text + "`";
  if (tag === "small") return " " + text;
  if (tag === "th" || tag === "td") return " " + text + " |";
  if (tag === "tr") return "|" + content + "\n";
  if (tag === "thead")
    return (
      content + "|" + " --- |".repeat(content.split("|").length - 2) + "\n"
    );
  return content;
}
function pagePrompt(node: Node) {
  if (
    !("attrs" in node) ||
    !node.attrs.some((a) => a.value === "Copy agent setup")
  )
    return "";
  const body = node.childNodes.find(
    (n) => "tagName" in n && n.tagName === "textarea",
  );
  return body ? "\n\n## Agent setup\n\n" + render(body) + "\n\n" : "";
}
function main(node: Node): Node | undefined {
  if ("tagName" in node && node.tagName === "main") return node;
  if ("childNodes" in node)
    for (const child of node.childNodes) {
      const found = main(child);
      if (found) return found;
    }
}
const root = "dist/client/";
for (const page of ["index", "pricing", "benchmark", "privacy", "terms"]) {
  const html = read(root + (page === "index" ? "" : page + "/") + "index.html");
  const body = main(parse(html));
  if (!body) throw Error("Missing public page " + page);
  let md = render(body)
    .trim()
    .replace(/\*\* +([.,!?])/g, "**$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\]\(([^)]+)\)\[/g, "]($1) · [");
  if (page === "index") {
    md =
      read("home-frontmatter.txt").trimEnd() +
      "\n" +
      md +
      "\n\n[Set up EachID](https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md) · [Website accounts](https://eachid.dev/docs#website-accounts) · [Developer guide](https://eachid.dev/developer.md)";
  }
  if (page === "pricing") md = md.replace(/^# Pricing/, "# EachID pricing");
  if (page === "benchmark") md += "\n\n## Agent prompt\n\n" + benchmarkPrompt;
  if (
    /undefined|\[object Object\]|�|<script|\]\(\//.test(md) ||
    !/^# /m.test(md)
  )
    throw Error("Malformed Markdown for " + page);
  for (const dir of ["public/", root])
    writeFileSync(dir + page + ".md", md + "\n");
}
const guides = [
  "index.md",
  "developer.md",
  "auth.md",
  "pricing.md",
  "benchmark.md",
  "privacy.md",
  "terms.md",
  ".well-known/agent-skills/eachid/SKILL.md",
  ".well-known/agent-skills/eachid-accounts/SKILL.md",
];
const all =
  guides
    .map((path) =>
      read(root + path)
        .replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "")
        .trim(),
    )
    .join("\n\n---\n\n") + "\n";
for (const dir of ["public/", root]) writeFileSync(dir + "llms-full.txt", all);

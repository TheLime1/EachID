import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { marked, Renderer, type Token } from "marked";
import { integrationPattern } from "./src/components/integration-name.tsx";
import { createHighlighter } from "shiki";

export type Sample = { label: string; hint?: string; text: string; html: string };
type Block = { html: string } | { samples: Sample[] };
type Section = {
  title: string;
  id: string;
  depth: number;
  blocks: Block[];
  markdown: string;
};

export const guideFile = fileURLToPath(
  new URL("./public/developer.md", import.meta.url),
);

// Compile only the repository's public guide. No parser or highlighting engine ships to the browser.
export async function compileGuide() {
  const markdown = readFileSync(guideFile, "utf8")
    .replaceAll("\r\n", "\n")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .trim();
  const sections: Section[] = [];
  const theme = "github-dark-default";
  const highlighter = await createHighlighter({
    themes: [theme],
    langs: ["http", "bash", "json", "toml", "ts", "python"],
  });
  try {
    // Only decorate visible prose. Keep code, links' destinations and copyable source intact.
    const renderer = new Renderer();
    const renderText = renderer.text.bind(renderer);
    renderer.text = (token) => {
      const html = renderText(token);
      return "tokens" in token && token.tokens
        ? html
        : html.replace(integrationPattern, '<span data-integration="$1">$1</span>');
    };
    const pending: Token[] = [];
    let section: Section;
    function flush() {
      if (!pending.length) return;
      const html = marked
        .parser(pending.splice(0), { ...marked.defaults, renderer })
        .replaceAll('href="https://eachid.dev/', 'href="/');
      section.blocks.push({ html });
    }
    for (const token of marked.lexer(markdown)) {
      if (token.type === "heading") {
        flush();
        const id =
          token.text === "Connect via MCP"
            ? "workspace-mcp"
            : token.text === "Verify a signup"
              ? "verify-an-account-signup"
              : token.text.toLowerCase().replaceAll(" ", "-");
        section = {
          id,
          title: token.text,
          depth: token.depth,
          blocks: [],
          markdown: "",
        };
        sections.push(section);
      }
      section!.markdown += token.raw;
      if (token.type === "heading" || token.type === "space") continue;
      if (token.type !== "code") {
        pending.push(token);
        continue;
      }
      flush();
      const [info, hint] = (token.lang || "text").split(" | ");
      const [lang, ...label] = info.split(" ");
      const previous = section!.blocks.at(-1);
      const block =
        previous && "samples" in previous
          ? previous
          : { samples: [] as Sample[] };
      if (block !== previous) section!.blocks.push(block);
      block.samples.push({
        label: label.join(" ") || lang,
        hint,
        text: token.text,
        html: highlighter.codeToHtml(token.text, { theme, lang }),
      });
    }
    flush();
    return sections;
  } finally {
    highlighter.dispose();
  }
}

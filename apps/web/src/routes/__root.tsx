import { HeadContent, Scripts, createRootRoute } from "@tanstack/react-router";

import appCss from "../styles.css?url";
import { PublicSearchTool } from "../components/public-search-tool";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: "EachID · Agent identity infrastructure",
      },
      { name: "agent:instructions", content: "For setup, read https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md. Connect to https://api.eachid.dev/mcp for documentation and authorized workspace actions." },
      { name: "agent:skill", content: "https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md" },
      { name: "agent:mcp", content: "https://api.eachid.dev/mcp" },
      { name: "agent:endpoint", content: "https://eachid.dev/.well-known/search?q={query}" },
      { name: "agent:method", content: "GET" },
      { name: "agent:documentation", content: "https://eachid.dev/docs" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/images/eachid-logo.svg" },
      { rel: "agent-skills", type: "application/json", href: "/.well-known/agent-skills/index.json" },
      { rel: "service-desc", type: "application/json", href: "/openapi.json" },
      { rel: "service-doc", type: "text/markdown", href: "/auth.md" },
      { rel: "describedby", type: "text/plain", href: "/llms.txt" },
      { rel: "api-catalog", type: "application/linkset+json", href: "/.well-known/api-catalog" },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <PublicSearchTool />
        {children}

        <Scripts />
      </body>
    </html>
  );
}

import { HeadContent, Scripts, createRootRoute } from "@tanstack/react-router";

import appCss from "../styles.css?url";
import { PublicSearchTool } from "../components/public-search-tool";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { name: "color-scheme", content: "only dark" },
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
      // Cloudflare injects the four search tags on the linked hostname.
      { name: "agent:skill", content: "https://eachid.dev/.well-known/agent-skills/eachid/SKILL.md" },
      { name: "agent:mcp", content: "https://api.eachid.dev/mcp" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", sizes: "any", href: "/favicon.svg" },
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

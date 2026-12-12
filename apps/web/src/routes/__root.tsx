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
      { name: "agent:instructions", content: "Search public EachID developer documentation by keyword. Request application/json for structured results." },
      { name: "agent:endpoint", content: "https://eachid.dev/.well-known/search?q={query}" },
      { name: "agent:method", content: "GET" },
      { name: "agent:documentation", content: "https://eachid.dev/docs" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/images/eachid-logo.svg" },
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

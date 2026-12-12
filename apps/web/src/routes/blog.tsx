import { createFileRoute, Outlet } from "@tanstack/react-router";
import { SiteHeader, SiteFooter } from "../components/site-chrome";
import blogCss from "../blog.css?url";

export const Route = createFileRoute("/blog")({
  head: () => ({
    links: [{ rel: "stylesheet", href: blogCss }],
    meta: [{ name: "theme-color", content: "#070809" }],
  }),
  component: () => (
    <div className="public-site journal">
      <SiteHeader current="Blog" />
      <main className="site-width">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  ),
});

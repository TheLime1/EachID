import { lazy, Suspense } from "react";
import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { ArrowLeft, Play } from "lucide-react";
import { Brand } from "../components/brand";
import { DashboardLink } from "../components/site-chrome";
import { publicHead } from "../seo";
import scalarCss from "@scalar/api-reference-react/style.css?url";
import apiCss from "../api.css?url";

const Reference = lazy(() =>
  import("@scalar/api-reference-react").then((m) => ({
    default: m.ApiReferenceReact,
  })),
);

export const Route = createFileRoute("/docs_/api")({
  head: () => {
    const head = publicHead(
      "/docs/api",
      "API reference · EachID",
      "Explore EachID REST API endpoints, parameters, authentication and example responses for agent inboxes, domains and messages.",
      "/api.md",
    );
    return {
      ...head,
      links: [
        ...head.links,
        { rel: "stylesheet", href: scalarCss },
        { rel: "stylesheet", href: apiCss },
      ],
    };
  },
  component: Api,
});

function Api() {
  const ready = useHydrated();
  const fallback = (
    <div className="api-intro">
      <h1>EachID workspace API</h1>
      <p>
        Browse <a href="/api.md">all endpoints in Markdown</a> or download the{" "}
        <a href="/openapi.json">OpenAPI specification</a>.
      </p>
    </div>
  );
  return (
    <div className="public-site api-page">
      <header className="api-header">
        <Brand />
        <a href="/docs">
          <ArrowLeft size={14} />
          Guide
        </a>
        <a href="/docs#playground">
          <Play size={14} />
          Playground
        </a>
        <DashboardLink />
      </header>
      <Suspense fallback={fallback}>
        {ready ? (
          <Reference
            configuration={{
              url: "/openapi.json",
              theme: "default",
              layout: "modern",
              darkMode: true,
              forceDarkModeState: "dark",
              hideDarkModeToggle: true,
              withDefaultFonts: false,
              showDeveloperTools: "never",
              hideClientButton: true,
              hideTestRequestButton: true,
              persistAuth: false,
              telemetry: false,
              featuredClients: [
                "shell/curl",
                "js/fetch",
                "python/requests",
                "node/fetch",
                "go/native",
              ],
              showSidebar: true,
              defaultHttpClient: { targetKey: "shell", clientKey: "curl" },
            }}
          />
        ) : (
          fallback
        )}
      </Suspense>
    </div>
  );
}

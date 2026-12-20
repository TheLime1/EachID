import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eachid",
    entrypoint: "./edge.ts",
    assets: {
      runWorkerFirst: [
        "/", "/docs", "/docs/*", "/blog", "/blog/*", "/pricing", "/pricing/", "/benchmark", "/benchmark/*", "/workspace", "/workspace/*",
        "/.well-known/*", "/*.md", "/llms.txt", "/llms-full.txt", "/openapi.json", "/v1/agent-profile",
      ],
    },
    env: { ASSETS: bindings.assets(), DASHBOARD_SECRET: bindings.secret() },
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: false,
  },
});

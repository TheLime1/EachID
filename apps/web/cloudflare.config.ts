import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eachid",
    entrypoint: "./edge.ts",
    assets: {
      runWorkerFirst: [
        "/", "/docs", "/docs/", "/docs/search", "/blog", "/blog/*", "/pricing", "/pricing/", "/workspace", "/workspace/*",
        "/.well-known/*", "/*.md", "/llms.txt", "/llms-full.txt", "/openapi.json", "/v1/agent-profile",
      ],
    },
    env: { ASSETS: bindings.assets() },
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: false,
  },
});

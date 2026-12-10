import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eachid",
    entrypoint: "./edge.ts",
    assets: { runWorkerFirst: ["/", "/docs", "/docs/", "/.well-known/*", "/*.md"] },
    env: { ASSETS: bindings.assets() },
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: false,
  },
});

import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eachid-email",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: false,
    previewUrls: false,
    env: {
      EMAIL_API_ORIGIN: bindings.secret(),
      EMAIL_INGEST_SECRET: bindings.secret(),
    },
  },
});

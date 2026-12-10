import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eachid",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: false,
  },
});

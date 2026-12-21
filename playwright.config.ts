import { defineConfig } from "@playwright/test";
import { baseURL, port } from "./tests/fixtures/origin";
export default defineConfig({
  testDir: "./tests/browser",
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: "bun run preview",
    url: baseURL,
    env: { PORT: port },
    reuseExistingServer: !process.env.CI,
  },
});

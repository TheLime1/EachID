import { posts, articlePath } from "./blog-posts.ts";
import tailwind from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import { generateDiscoveryAssets } from "./discovery-assets.ts";

import { compileGuide, guideFile } from "./compile-guide";

let guide: ReturnType<typeof compileGuide> | undefined;
let downloads: ReturnType<typeof generateDiscoveryAssets>;
const config = defineConfig({
  // Keep Vite's listener and TanStack's prerender fetches on the same loopback address.
  preview: { host: "127.0.0.1" },
  resolve: { tsconfigPaths: true },
  ssr: { noExternal: ["zod"] },
  plugins: [
    {
      name: "eachid-local-dashboard",
      apply: "serve",
      config(_, { mode }) {
        const env = loadEnv(mode, import.meta.dirname, ["DASHBOARD_SECRET", "VITE_EACHID_API_URL"]);
        const target = env.VITE_EACHID_API_URL;
        if (!env.DASHBOARD_SECRET || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(target)) return;
        return { server: { proxy: {
          "^/workspace/keys(?:/[a-f0-9-]{36})?$": {
            target,
            headers: { "X-EachID-Dashboard": env.DASHBOARD_SECRET },
          },
        } } };
      },
    },
    {
      name: "eachid-guide",
      resolveId: (id) => (id === "virtual:eachid-guide" ? "\0" + id : null),
      async load(id) {
        if (id !== "\0virtual:eachid-guide") return;
        this.addWatchFile(guideFile);
        guide ??= compileGuide();
        return "export default " + JSON.stringify(await guide);
      },
      watchChange(path) {
        if (path.replaceAll("\\", "/") === guideFile.replaceAll("\\", "/"))
          guide = undefined;
      },
    },
    {
      name: "eachid-discovery-assets",
      configResolved() {
        downloads = generateDiscoveryAssets();
      },
      generateBundle() {
        if (this.environment.name !== "client") return;
        for (const [fileName, source] of downloads)
          this.emitFile({ type: "asset", fileName, source });
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const fileName = req.url?.split("?")[0].slice(1);
          const source = fileName && downloads.get(fileName);
          if (!source || (req.method !== "GET" && req.method !== "HEAD")) return next();
          res.setHeader("Content-Type", "text/markdown; charset=utf-8");
          res.end(source);
        });
      },
    },
    tailwind(),
    tanstackStart({
      pages: [
        { path: "/" },
        { path: "/docs" },
        { path: "/docs/api" },
        { path: "/docs/verified-websites" },
        { path: "/pricing" },
        { path: "/privacy" },
        { path: "/terms" },
        { path: "/benchmark" },
        { path: "/benchmark/run" },
        { path: "/workspace" },
        { path: "/blog" },
        ...posts.map((post) => ({ path: articlePath(post) })),
      ],
      prerender: {
        enabled: true,
        crawlLinks: false,
        retryCount: 2,
        retryDelay: 500,
      },
    }),
    viteReact(),
  ],
});

export default config;

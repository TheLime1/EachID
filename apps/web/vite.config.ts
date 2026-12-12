import { posts, articlePath } from "./blog-posts.ts";
import tailwind from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import { generateDiscoveryAssets } from "./discovery-assets.ts";

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  ssr: { noExternal: ["zod"] },
  plugins: [
    {
      name: "eachid-discovery-assets",
      configResolved: generateDiscoveryAssets,
    },
    tailwind(),
    tanstackStart({
      pages: [
        { path: "/" },
        { path: "/docs" },
        { path: "/pricing" },
        { path: "/workspace" },
        { path: "/blog" },
        ...posts.map(post => ({ path: articlePath(post) })),
      ],
      prerender: { enabled: true, crawlLinks: false },
    }),
    viteReact(),
  ],
});

export default config;

import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { resolveAndParseConfig } from "@cloudflare/config";
import definition from "./cloudflare.config";
import {
  cleanBuildOutputDir,
  getWorkerBundleDir,
  writeAssets,
  writeRootConfig,
  writeWorkerConfig,
} from "@cloudflare/build-output-utils";

const root = import.meta.dir;
const context = { isPreview: false, mode: "production" };
const parsed = await resolveAndParseConfig(definition, context);
if (!parsed.success) throw parsed.error;
const config = parsed.data;
if (!config.worker) throw new Error("Missing frontend Worker configuration");
await cleanBuildOutputDir(root);
const bundle = getWorkerBundleDir(root);
await mkdir(bundle, { recursive: true });
// The asset binding can omit Content-Length. Estimate once from the uncompressed
// deployed files so GET and HEAD agree without buffering a stream per request.
const assets = resolve(root, "dist/client");
const markdownTokens: Record<string, number> = {};
for await (const filename of new Bun.Glob("**/*.md").scan({
  cwd: assets,
  dot: true,
})) {
  markdownTokens["/" + filename.replaceAll("\\", "/")] = Math.ceil(
    Bun.file(resolve(assets, filename)).size / 4,
  );
}
markdownTokens["/llms-full.txt"] = Math.ceil(
  Bun.file(resolve(assets, "llms-full.txt")).size / 4,
);
const pageMarkdown: Record<string, string> = {};
for (const page of ["index", "benchmark", "pricing"]) {
  pageMarkdown[`/${page}.md`] = await Bun.file(resolve(assets, page + ".md")).text();
}
const build = await Bun.build({
  entrypoints: [resolve(root, "edge.ts")],
  target: "browser",
  define: {
    __MARKDOWN_TOKENS__: JSON.stringify(markdownTokens),
    __PAGE_MARKDOWN__: JSON.stringify(pageMarkdown),
  },
  outdir: bundle,
  naming: "index.js",
});
if (!build.success) throw new Error(build.logs.join("\n"));
await writeAssets({ root, sourceDirectory: assets });
await writeRootConfig({ root, buildContext: context });
await writeWorkerConfig({
  root,
  config: config.worker,
  manifest: { type: "partial", mainModule: "index.js", modules: {} },
});

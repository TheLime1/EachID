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
const build = await Bun.build({
  entrypoints: [resolve(root, "edge.ts")],
  target: "browser",
  outdir: bundle,
  naming: "index.js",
});
if (!build.success) throw new Error(build.logs.join("\n"));
await writeAssets({ root, sourceDirectory: resolve(root, "dist/client") });
await writeRootConfig({ root, buildContext: context });
await writeWorkerConfig({
  root,
  config: config.worker,
  manifest: { type: "partial", mainModule: "index.js", modules: {} },
});

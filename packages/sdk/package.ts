const { name, version } = await Bun.file("package.json").json();
export {};
const metadata = {
  name,
  version,
  type: "module",
  exports: { ".": { types: "./index.d.ts", import: "./index.js" } },
  types: "./index.d.ts",
};
await Bun.write("dist/package.json", JSON.stringify(metadata, null, 2) + "\n");

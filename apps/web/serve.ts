import { resolve, sep } from "node:path";
const root = resolve(import.meta.dir, "dist/client");
const server = Bun.serve({
  hostname: "0.0.0.0",
  port: Number(process.env.PORT || 3000),
  async fetch(request) {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response("Invalid URL", { status: 400 });
    }
    const full = resolve(root, "." + path);
    if (full !== root && !full.startsWith(root + sep))
      return new Response("Forbidden", { status: 403 });
    for (const file of [
      Bun.file(resolve(full, "index.html")),
      Bun.file(full),
    ]) {
      if (await file.exists()) return new Response(file);
    }
    return new Response("Page not found", { status: 404 });
  },
});
console.log("Serving static build on port", server.port);

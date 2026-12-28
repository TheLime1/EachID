import { expect, test } from "@playwright/test";

test("homepage advertises a crawlable square raster favicon", async ({ request }) => {
  const home = await request.get("/");
  expect(home.ok()).toBe(true);
  const html = await home.text();
  const icon = html.match(/<link\b[^>]*\brel="icon"[^>]*>/i)?.[0] ?? "";
  expect(icon).toContain('href="/favicon.png"');
  expect(icon).toContain('type="image/png"');
  expect(icon).toContain('sizes="96x96"');

  const png = await request.get("/favicon.png");
  expect(png.ok()).toBe(true);
  expect(png.headers()["content-type"]).toContain("image/png");
  const bytes = await png.body();
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(bytes.readUInt32BE(16)).toBe(96);
  expect(bytes.readUInt32BE(20)).toBe(96);

  const ico = await request.get("/favicon.ico");
  expect(ico.ok()).toBe(true);
  const fallback = await ico.body();
  expect(fallback.subarray(0, 4).toString("hex")).toBe("00000100");
  const sizes = Array.from({ length: fallback.readUInt16LE(4) }, (_, i) => [
    fallback[6 + i * 16],
    fallback[7 + i * 16],
  ]);
  expect(sizes).toContainEqual([48, 48]);
  expect(sizes).toContainEqual([96, 96]);
});

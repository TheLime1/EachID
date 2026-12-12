import { expect, test } from "bun:test";
import { safeMailHtml } from "./mail-content";

test("formatted mail keeps layout and normal links without external loads or active elements", () => {
  const html = safeMailHtml(`<head><title>Noise</title><style>p{color:red}</style></head>
    <table><tr><td style="padding: 12px; color:#abc; background:url(https://example.test/pixel)">
    <strong>Hello</strong><img src="https://example.test/pixel">
    <a href="https://example.test/read?a=1&amp;b=2" onclick="bad()">View</a>
    <a href="javascript:bad()">No</a><form><input></form>
    <script>bad()</script><iframe src="https://example.test/pixel"></iframe></td></tr></table>`);
  expect(html).toContain("<strong>Hello</strong>");
  expect(html).toContain("padding:12px");
  expect(html).toContain("color:#abc");
  expect(html).toContain('href="https://example.test/read?a=1&amp;b=2"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).not.toMatch(/pixel|bad\(|javascript|onclick|iframe|<form|<input|Noise|<script|<img/);
  expect(safeMailHtml('<img src="https://example.test/pixel">')).toBeUndefined();
});

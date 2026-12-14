// Publish both skills as one release. Keep old hashes so clients can distinguish
// an unmodified installation from a user's local edits.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import current from "./releases.json";

const [version, summary] = process.argv.slice(2);
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? "") ||
    Bun.semver.order(version, current.version) !== 1 ||
    !summary?.trim() || summary.length > 220) {
  throw new Error('Use bun skills/release.ts <higher major.minor.patch> "<short summary>"');
}
const files = current.skills.map(({ name, topic, digest, previous }) => {
  const path = new URL("./" + name + "/SKILL.md", import.meta.url);
  const source = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  const header = '  version: "' + current.version + '"';
  if (!source.startsWith("---\nname: " + name + "\nmetadata:\n" + header + "\n"))
    throw new Error("Unexpected skill metadata for " + name);
  const markdown = source.replace(header, '  version: "' + version + '"');
  return { path, markdown, entry: {
    name, topic, digest: "sha256:" + createHash("sha256").update(markdown).digest("hex"),
    previous: [digest, ...previous],
  } };
});
const release = { version, summary: summary.trim(), skills: files.map(file => file.entry) };
for (const file of files) writeFileSync(file.path, file.markdown);
writeFileSync(new URL("./releases.json", import.meta.url), JSON.stringify(release, null, 2) + "\n");

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serverCard } from "@eachid/contracts/mcp";

export function generateDiscoveryAssets() {
  const wellKnown = fileURLToPath(new URL("./public/.well-known/", import.meta.url));
  writeFileSync(join(wellKnown, "mcp/server-card.json"), JSON.stringify(serverCard, null, 2) + "\n");
  const skill = readFileSync(new URL("../../skills/eachid/SKILL.md", import.meta.url));
  const description = /^description: (.+)$/m.exec(skill.toString("utf8"))?.[1]?.trim();
  if (!description) throw new Error("The EachID skill requires a frontmatter description");
  const directory = join(wellKnown, "agent-skills");
  const entry = {
    name: "eachid",
    type: "skill-md",
    description,
    url: "/.well-known/agent-skills/eachid/SKILL.md",
    digest: "sha256:" + createHash("sha256").update(skill).digest("hex"),
  };
  const index = {
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [entry],
  };
  mkdirSync(join(directory, entry.name), { recursive: true });
  writeFileSync(join(directory, entry.name, "SKILL.md"), skill);
  writeFileSync(join(directory, "index.json"), JSON.stringify(index, null, 2) + "\n");
  copyFileSync(join(wellKnown, "ard.json"), join(wellKnown, "ai-catalog.json"));
}

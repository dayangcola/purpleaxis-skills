#!/usr/bin/env node
/**
 * Distributes the zero-dependency skills/shared/pa-cli.mjs into each standalone skill folder
 * so users installing a single skill (`npx skills add <repo> --skill committee`) get a
 * completely self-contained folder with zero broken relative imports.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = [
  "purpleaxis-start",
  "decision-passport",
  "trade-check",
  "committee",
  "twin-plan",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..");
const sourcePath = path.join(skillsRoot, "shared", "pa-cli.mjs");
const content = fs.readFileSync(sourcePath, "utf8");

const checkOnly = process.argv.includes("--check");
for (const skillName of SKILLS) {
  const destDir = path.join(skillsRoot, skillName, "scripts");
  const destPath = path.join(destDir, "pa-cli.mjs");
  if (checkOnly) {
    if (!fs.existsSync(destPath) || fs.readFileSync(destPath, "utf8") !== content) {
      console.error(`[sync-cli] Out of sync: ${destPath}`);
      process.exit(1);
    }
  } else {
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(destPath, content, { encoding: "utf8", mode: 0o755 });
  }
}

console.log(`[sync-cli] ${checkOnly ? "Verified" : "Synced"} pa-cli.mjs across ${SKILLS.length} skills.`);

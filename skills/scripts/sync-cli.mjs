#!/usr/bin/env node
/**
 * Distributes minimal-privilege zero-dependency scripts into each standalone skill folder
 * so users installing a single skill (`npx skills add <repo> --skill purpleaxis-committee`) get a
 * completely self-contained folder with only the capabilities that skill actually needs:
 *
 * - every scripted skill: `workspace.mjs` (shared local paths / data schema library, zero network)
 * - purpleaxis-committee, purpleaxis-twin-plan: `pa-cli.mjs` (network twins pull / opt-in login / opt-in sync / publish)
 * - purpleaxis-decision-passport, purpleaxis-trade-check: `local-store.mjs` (local status / list / save-local; zero network)
 * - all of the above + purpleaxis-start + purpleaxis-market-radar: read-only `workspace-status.mjs` (zero network, zero writes)
 *
 * Usage: node skills/scripts/sync-cli.mjs [--check]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PA_CLI_SKILLS = ["purpleaxis-committee", "purpleaxis-twin-plan"];
const LOCAL_STORE_SKILLS = ["purpleaxis-decision-passport", "purpleaxis-trade-check"];
const STATUS_SKILLS = [
  "purpleaxis-start",
  "purpleaxis-market-radar",
  "purpleaxis-committee",
  "purpleaxis-twin-plan",
  "purpleaxis-decision-passport",
  "purpleaxis-trade-check",
];
const WORKSPACE_LIB_SKILLS = STATUS_SKILLS;
const FORBIDDEN = {
  "pa-cli.mjs": ["purpleaxis-start", "purpleaxis-decision-passport", "purpleaxis-trade-check", "purpleaxis-market-radar"],
  "local-store.mjs": ["purpleaxis-start", "purpleaxis-market-radar"],
};

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..");
const checkOnly = process.argv.includes("--check");
let problems = 0;

function syncFile(sourceName, targetSkills, mode) {
  const sourcePath = path.join(skillsRoot, "shared", sourceName);
  const content = fs.readFileSync(sourcePath, "utf8");
  for (const skillName of targetSkills) {
    const destDir = path.join(skillsRoot, skillName, "scripts");
    const destPath = path.join(destDir, sourceName);
    if (checkOnly) {
      if (!fs.existsSync(destPath) || fs.readFileSync(destPath, "utf8") !== content) {
        console.error(`[sync-cli] Out of sync: ${destPath}`);
        problems += 1;
      }
    } else {
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(destPath, content, { encoding: "utf8", mode });
      fs.chmodSync(destPath, mode);
    }
  }
}

syncFile("workspace.mjs", WORKSPACE_LIB_SKILLS, 0o644);
syncFile("workspace-status.mjs", STATUS_SKILLS, 0o755);
syncFile("pa-cli.mjs", PA_CLI_SKILLS, 0o755);
syncFile("local-store.mjs", LOCAL_STORE_SKILLS, 0o755);

for (const [fileName, skills] of Object.entries(FORBIDDEN)) {
  for (const skillName of skills) {
    const forbiddenPath = path.join(skillsRoot, skillName, "scripts", fileName);
    if (!fs.existsSync(forbiddenPath)) continue;
    if (checkOnly) {
      console.error(`[sync-cli] Least-privilege violation: ${forbiddenPath} should not exist`);
      problems += 1;
    } else {
      fs.unlinkSync(forbiddenPath);
    }
  }
}

// Every SKILL.md `name:` must match its folder name (installers key on it).
for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const skillMd = path.join(skillsRoot, entry.name, "SKILL.md");
  if (!fs.existsSync(skillMd)) continue;
  const match = fs.readFileSync(skillMd, "utf8").match(/^---\r?\n[\s\S]*?^name:\s*(.+?)\s*$/m);
  if (!match || match[1] !== entry.name) {
    console.error(`[sync-cli] SKILL.md name mismatch in ${entry.name}: ${match ? match[1] : "(missing)"}`);
    problems += 1;
  }
}

if (problems > 0) {
  process.exit(1);
}
console.log(`[sync-cli] ${checkOnly ? "Verified" : "Synced"} shared scripts into ${STATUS_SKILLS.length} skills.`);

#!/usr/bin/env node
/**
 * Distributes minimal-privilege zero-dependency scripts into each standalone skill folder
 * so users installing a single skill (`npx skills add <repo> --skill committee`) get a
 * completely self-contained folder with only the capabilities that skill actually needs:
 *
 * - committee, twin-plan: full `pa-cli.mjs` (network twins pull / opt-in login / opt-in sync / publish)
 * - decision-passport, trade-check: `local-store.mjs` only (local-only status + save-local; zero network)
 * - purpleaxis-start: standalone read-only `workspace-status.mjs` (zero network, zero writes)
 * - market-radar: scriptless
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PA_CLI_SKILLS = ["committee", "twin-plan"];
const LOCAL_STORE_SKILLS = ["decision-passport", "trade-check"];
const FORBIDDEN_PA_CLI_SKILLS = ["purpleaxis-start", "decision-passport", "trade-check", "market-radar"];

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..");
const checkOnly = process.argv.includes("--check");

function syncFile(sourceName, targetSkills) {
  const sourcePath = path.join(skillsRoot, "shared", sourceName);
  const content = fs.readFileSync(sourcePath, "utf8");
  for (const skillName of targetSkills) {
    const destDir = path.join(skillsRoot, skillName, "scripts");
    const destPath = path.join(destDir, sourceName);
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
}

syncFile("pa-cli.mjs", PA_CLI_SKILLS);
syncFile("local-store.mjs", LOCAL_STORE_SKILLS);

for (const skillName of FORBIDDEN_PA_CLI_SKILLS) {
  const forbiddenPath = path.join(skillsRoot, skillName, "scripts", "pa-cli.mjs");
  if (fs.existsSync(forbiddenPath)) {
    if (checkOnly) {
      console.error(`[sync-cli] Least-privilege violation: ${forbiddenPath} should not exist`);
      process.exit(1);
    } else {
      fs.unlinkSync(forbiddenPath);
    }
  }
}

console.log(
  `[sync-cli] ${checkOnly ? "Verified" : "Synced"} pa-cli.mjs (${PA_CLI_SKILLS.length} skills) and local-store.mjs (${LOCAL_STORE_SKILLS.length} skills).`,
);

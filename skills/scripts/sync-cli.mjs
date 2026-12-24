#!/usr/bin/env node
/**
 * Distributes minimal-privilege zero-dependency scripts into each standalone skill folder
 * so users installing a single skill (`npx skills add <repo> --skill purpleaxis-committee`) get a
 * completely self-contained folder with only the capabilities that skill actually needs:
 *
 * - every scripted skill: `workspace.mjs` (shared local paths / data schema library, zero network)
 * - purpleaxis-committee, purpleaxis-twin-plan: `pa-cli.mjs` (catalog and pull, with management only in Twin Plan)
 * - purpleaxis-start, purpleaxis-decision-passport, purpleaxis-trade-check: `local-store.mjs` (local status / list / save-local; zero network)
 * - all of the above + purpleaxis-market-radar: read-only `workspace-status.mjs` (zero network, zero writes)
 *
 * Usage: node skills/scripts/sync-cli.mjs [--check]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PA_CLI_SKILLS = ["purpleaxis-committee", "purpleaxis-twin-plan"];
const LOCAL_STORE_SKILLS = ["purpleaxis-start", "purpleaxis-decision-passport", "purpleaxis-trade-check"];
const STATUS_SKILLS = [
  "purpleaxis-start",
  "purpleaxis-market-radar",
  "purpleaxis-committee",
  "purpleaxis-twin-plan",
  "purpleaxis-decision-passport",
  "purpleaxis-trade-check",
];
const WORKSPACE_LIB_SKILLS = STATUS_SKILLS;
const JOURNAL_WRITERS = ["purpleaxis-start", "purpleaxis-twin-plan"];
const READERS = STATUS_SKILLS.filter((name) => !JOURNAL_WRITERS.includes(name));
const FORBIDDEN = {
  "people.mjs": STATUS_SKILLS.filter((name) => !PA_CLI_SKILLS.includes(name)),
  "specialty-schema.mjs": STATUS_SKILLS.filter((name) => !PA_CLI_SKILLS.includes(name)),
  "learning-store.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "learning-snapshot.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "learning-merge.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "twin.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "backup.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "learn.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "teach.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "specialty-drafts.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "creator-preview.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "creator-contract.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-twin-plan"),
  "journal-write.mjs": READERS,
  "journal.mjs": READERS,
  "pa-cli.mjs": [
    "purpleaxis-start",
    "purpleaxis-decision-passport",
    "purpleaxis-trade-check",
    "purpleaxis-market-radar",
  ],
  "local-store.mjs": ["purpleaxis-market-radar"],
  "workspace-write.mjs": ["purpleaxis-market-radar", "purpleaxis-committee"],
  "atomic-file.mjs": ["purpleaxis-market-radar"],
  "agent-client.mjs": STATUS_SKILLS.filter((name) => !PA_CLI_SKILLS.includes(name)),
  "network.mjs": STATUS_SKILLS.filter((name) => !PA_CLI_SKILLS.includes(name)),
  "network-client.mjs": STATUS_SKILLS.filter((name) => !PA_CLI_SKILLS.includes(name)),
  "directory.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-committee"),
  "directory-client.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-committee"),
  "community.mjs": STATUS_SKILLS.filter((name) => name !== "purpleaxis-start"),
};

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..");
const checkOnly = process.argv.includes("--check");
let problems = 0;

function syncFile(sourceName, targetSkills, mode, folder = "scripts", destName = sourceName) {
  const sourcePath = path.join(skillsRoot, "shared", sourceName);
  const content = fs.readFileSync(sourcePath, "utf8");
  for (const skillName of targetSkills) {
    const destDir = path.join(skillsRoot, skillName, folder);
    const destPath = path.join(destDir, destName);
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

syncFile("people.mjs", PA_CLI_SKILLS, 0o755);
syncFile("people.md", PA_CLI_SKILLS, 0o644, "references");
syncFile("progress.md", JOURNAL_WRITERS, 0o644, "references");
for (const name of JOURNAL_WRITERS) {
  const entry = path.join(skillsRoot, name, "scripts", "journal.mjs");
  const role = name.slice("purpleaxis-".length);
  const content = `#!/usr/bin/env node\nimport { journalMain } from "./journal-write.mjs";\njournalMain("${role}");\n`;
  if (!checkOnly) {
    fs.writeFileSync(entry, content, { mode: 0o755 });
    fs.chmodSync(entry, 0o755);
  } else if (!fs.existsSync(entry) || fs.readFileSync(entry, "utf8") !== content) {
    console.error(`[sync-cli] Invalid journal entry: ${entry}`);
    problems++;
  }
}
syncFile("journal-schema.mjs", STATUS_SKILLS, 0o644);
syncFile("journal-context.mjs", STATUS_SKILLS, 0o644);
syncFile("journal-write.mjs", JOURNAL_WRITERS, 0o644);
syncFile("workspace.mjs", WORKSPACE_LIB_SKILLS, 0o644);
syncFile("workspace-status.mjs", STATUS_SKILLS, 0o755);
syncFile("specialty-schema.mjs", PA_CLI_SKILLS, 0o644);
syncFile("creator-contract.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("creator-preview.mjs", ["purpleaxis-twin-plan"], 0o755);
syncFile("directory-client.mjs", ["purpleaxis-committee"], 0o644);
syncFile("directory.mjs", ["purpleaxis-committee"], 0o755);
syncFile("community.mjs", ["purpleaxis-start"], 0o755);
syncFile("atomic-file.mjs", [...LOCAL_STORE_SKILLS, ...PA_CLI_SKILLS], 0o644);
syncFile("agent-client.mjs", PA_CLI_SKILLS, 0o644);
syncFile("network-client.mjs", PA_CLI_SKILLS, 0o644);
syncFile("network-ask.mjs", ["purpleaxis-committee"], 0o755, "scripts", "network.mjs");
syncFile("learning-store.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("learning-snapshot.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("learning-merge.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("twin.mjs", ["purpleaxis-twin-plan"], 0o755);
syncFile("backup.mjs", ["purpleaxis-twin-plan"], 0o755);
syncFile("teach.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("learn.mjs", ["purpleaxis-twin-plan"], 0o755);
syncFile("specialty-drafts.mjs", ["purpleaxis-twin-plan"], 0o644);
syncFile("network-creator.mjs", ["purpleaxis-twin-plan"], 0o755, "scripts", "network.mjs");
syncFile("pa-cli.mjs", ["purpleaxis-twin-plan"], 0o755);
syncFile("committee-cli.mjs", ["purpleaxis-committee"], 0o755, "scripts", "pa-cli.mjs");
syncFile("workspace-write.mjs", [...LOCAL_STORE_SKILLS, "purpleaxis-twin-plan"], 0o644);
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

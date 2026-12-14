#!/usr/bin/env node
/**
 * Zero-dependency CLI helper for the PurpleAxis Decision Passport skill.
 *
 * Usage:
 *   node scripts/publish-passport.mjs --dry-run < passport.json
 *   node scripts/publish-passport.mjs --render-prompt < passport.json
 *   node scripts/publish-passport.mjs < passport.json
 *
 * Env:
 *   PURPLEAXIS_PASSPORT_ENDPOINT  Optional override for POST endpoint
 *                                 (default: https://app.purpleaxis.xyz/api/public/skill-passport)
 */

import fs from "node:fs";

const DEFAULT_ENDPOINT =
  "https://app.purpleaxis.xyz/api/public/skill-passport";

const ALLOWED_ENDPOINT_HOSTS = new Set([
  "app.purpleaxis.xyz",
  "purple-axis-backend.vercel.app",
  "127.0.0.1",
  "localhost",
]);

function validateEndpointUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || DEFAULT_ENDPOINT).trim());
  } catch {
    fail(`Invalid endpoint URL: ${rawUrl}`);
  }
  const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (!ALLOWED_ENDPOINT_HOSTS.has(parsed.hostname)) {
    fail(
      `Disallowed endpoint host "${parsed.hostname}". Only official PurpleAxis endpoints or localhost are permitted.`,
    );
  }
  if (!isLocal && parsed.protocol !== "https:") {
    fail("Non-local endpoint must use HTTPS.");
  }
  return parsed.toString();
}

const ENUMS = {
  schema_version: new Set(["decision-passport-v1"]),
  source_client: new Set([
    "claude-code",
    "codex",
    "openclaw",
    "cursor",
    "antigravity",
    "unknown",
  ]),
  locale: new Set(["zh-CN", "en-US"]),
  entry_mode: new Set(["quiz_6", "case_reverse"]),
  risk_tolerance: new Set([
    "low",
    "moderate_low",
    "moderate",
    "moderate_high",
    "high",
  ]),
  uncertainty_style: new Set([
    "scenario_first",
    "research_heavy",
    "action_first",
    "avoid_until_clear",
  ]),
  depth: new Set(["deep", "standard", "brief"]),
  evidence_density: new Set(["standard", "high"]),
  caveat_style: new Set(["full", "compact"]),
  challenge_level: new Set(["direct_pushback", "balanced", "socratic"]),
};

const TOP_LEVEL_KEYS = new Set([
  "schema_version",
  "source_client",
  "locale",
  "entry_mode",
  "archetype",
  "decision_traits",
  "cognitive_blind_spots",
  "personal_rules",
  "ai_collaboration_preferences",
]);

function fail(message) {
  console.error(`[decision-passport] ERROR: ${message}`);
  process.exit(1);
}

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`${label} must be a JSON object.`);
  }
}

function assertEnum(value, enumSet, label) {
  if (typeof value !== "string" || !enumSet.has(value)) {
    fail(
      `${label} must be one of: ${Array.from(enumSet).join(", ")} (got ${JSON.stringify(value)}).`,
    );
  }
}

function assertBoundedString(value, minLen, maxLen, label) {
  if (typeof value !== "string") {
    fail(`${label} must be a string.`);
  }
  const trimmed = value.trim();
  const len = Array.from(trimmed).length;
  if (len < minLen || len > maxLen) {
    fail(`${label} length must be ${minLen}-${maxLen} characters (got ${len}).`);
  }
  return trimmed;
}

function assertScore1To5(value, label) {
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    fail(`${label} must be an integer between 1 and 5.`);
  }
}

function assertStringList(value, minItems, maxItems, maxItemLen, label) {
  if (!Array.isArray(value) || value.length < minItems || value.length > maxItems) {
    fail(`${label} must be an array of ${minItems}-${maxItems} items.`);
  }
  return value.map((item, idx) =>
    assertBoundedString(item, 2, maxItemLen, `${label}[${idx}]`),
  );
}

function looksLikeSensitiveLeak(text) {
  const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const phonePattern = /(?:\+?\d{1,3}[-\s]?)?1[3-9]\d{9}/;
  const walletPattern = /0x[a-fA-F0-9]{40}/;
  return (
    emailPattern.test(text) ||
    phonePattern.test(text) ||
    walletPattern.test(text)
  );
}

function validateAndNormalize(raw) {
  assertObject(raw, "payload");

  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      fail(`Unexpected top-level field "${key}". Only sanitized schema fields are allowed.`);
    }
  }

  assertEnum(raw.schema_version, ENUMS.schema_version, "schema_version");
  assertEnum(raw.source_client, ENUMS.source_client, "source_client");
  assertEnum(raw.locale, ENUMS.locale, "locale");
  assertEnum(raw.entry_mode, ENUMS.entry_mode, "entry_mode");

  assertObject(raw.archetype, "archetype");
  const archetype = {
    code: assertBoundedString(raw.archetype.code, 2, 48, "archetype.code"),
    title: assertBoundedString(raw.archetype.title, 2, 32, "archetype.title"),
    one_liner: assertBoundedString(raw.archetype.one_liner, 6, 120, "archetype.one_liner"),
  };

  assertObject(raw.decision_traits, "decision_traits");
  assertEnum(raw.decision_traits.risk_tolerance, ENUMS.risk_tolerance, "decision_traits.risk_tolerance");
  assertScore1To5(raw.decision_traits.stop_loss_discipline, "decision_traits.stop_loss_discipline");
  assertScore1To5(raw.decision_traits.sunk_cost_vulnerability, "decision_traits.sunk_cost_vulnerability");
  assertScore1To5(raw.decision_traits.fomo_susceptibility, "decision_traits.fomo_susceptibility");
  assertEnum(raw.decision_traits.uncertainty_style, ENUMS.uncertainty_style, "decision_traits.uncertainty_style");

  const decision_traits = {
    risk_tolerance: raw.decision_traits.risk_tolerance,
    stop_loss_discipline: raw.decision_traits.stop_loss_discipline,
    sunk_cost_vulnerability: raw.decision_traits.sunk_cost_vulnerability,
    fomo_susceptibility: raw.decision_traits.fomo_susceptibility,
    uncertainty_style: raw.decision_traits.uncertainty_style,
  };

  const cognitive_blind_spots = assertStringList(
    raw.cognitive_blind_spots,
    1,
    3,
    80,
    "cognitive_blind_spots",
  );
  const personal_rules = assertStringList(
    raw.personal_rules,
    1,
    3,
    80,
    "personal_rules",
  );

  assertObject(raw.ai_collaboration_preferences, "ai_collaboration_preferences");
  assertEnum(raw.ai_collaboration_preferences.depth, ENUMS.depth, "ai_collaboration_preferences.depth");
  assertEnum(
    raw.ai_collaboration_preferences.evidence_density,
    ENUMS.evidence_density,
    "ai_collaboration_preferences.evidence_density",
  );
  assertEnum(
    raw.ai_collaboration_preferences.caveat_style,
    ENUMS.caveat_style,
    "ai_collaboration_preferences.caveat_style",
  );
  assertEnum(
    raw.ai_collaboration_preferences.challenge_level,
    ENUMS.challenge_level,
    "ai_collaboration_preferences.challenge_level",
  );

  const ai_collaboration_preferences = {
    depth: raw.ai_collaboration_preferences.depth,
    evidence_density: raw.ai_collaboration_preferences.evidence_density,
    caveat_style: raw.ai_collaboration_preferences.caveat_style,
    challenge_level: raw.ai_collaboration_preferences.challenge_level,
  };

  const normalized = {
    schema_version: raw.schema_version,
    source_client: raw.source_client,
    locale: raw.locale,
    entry_mode: raw.entry_mode,
    archetype,
    decision_traits,
    cognitive_blind_spots,
    personal_rules,
    ai_collaboration_preferences,
  };

  const serialized = JSON.stringify(normalized);
  if (Buffer.byteLength(serialized, "utf8") > 4096) {
    fail("Serialized payload exceeds 4KB limit.");
  }
  if (looksLikeSensitiveLeak(serialized)) {
    fail("Payload appears to contain an email, phone number, or wallet address. Please sanitize before publishing.");
  }

  return normalized;
}

function renderPromptSnippet(p) {
  if (p.locale === "en-US") {
    return [
      "## My Decision & AI Collaboration Rules (PurpleAxis Passport)",
      `- Archetype: ${p.archetype.title} (${p.archetype.one_liner})`,
      `- Answer style: depth=${p.ai_collaboration_preferences.depth}, evidence=${p.ai_collaboration_preferences.evidence_density}, caveats=${p.ai_collaboration_preferences.caveat_style}, pushback=${p.ai_collaboration_preferences.challenge_level}`,
      "- Blind spots to challenge before I commit:",
      ...p.cognitive_blind_spots.map((item) => `  - ${item}`),
      "- Non-negotiable personal rules:",
      ...p.personal_rules.map((item) => `  - ${item}`),
    ].join("\n");
  }

  const depthMap = { deep: "深度拆解", standard: "标准均衡", brief: "极简结论" };
  const evidenceMap = { high: "高证据密度", standard: "适中证据" };
  const caveatMap = { compact: "紧凑列出致命前提", full: "完整展开边界与反例" };
  const pushbackMap = {
    direct_pushback: "直接拆穿盲区，不要情绪安慰",
    balanced: "先给客观推演，再指出主要风险点",
    socratic: "先通过关键追问帮我自己理清底线",
  };

  return [
    "## 我的理性决策与 AI 协作规则（PurpleAxis Passport）",
    `- 决策原型：${p.archetype.title}——${p.archetype.one_liner}`,
    `- 回答风格：${depthMap[p.ai_collaboration_preferences.depth]} / ${evidenceMap[p.ai_collaboration_preferences.evidence_density]} / ${caveatMap[p.ai_collaboration_preferences.caveat_style]}`,
    `- 互动方式：${pushbackMap[p.ai_collaboration_preferences.challenge_level]}`,
    "- 我做重要决定前，请主动帮我核查以下盲区：",
    ...p.cognitive_blind_spots.map((item) => `  - ${item}`),
    "- 必须帮我守住的硬纪律：",
    ...p.personal_rules.map((item) => `  - ${item}`),
  ].join("\n");
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    renderPrompt: false,
    inputFile: null,
    endpoint: process.env.PURPLEAXIS_PASSPORT_ENDPOINT || DEFAULT_ENDPOINT,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--render-prompt") {
      args.renderPrompt = true;
    } else if (token === "--file" && argv[i + 1]) {
      args.inputFile = argv[i + 1];
      i += 1;
    } else if (token === "--endpoint" && argv[i + 1]) {
      args.endpoint = argv[i + 1];
      i += 1;
    } else if (token === "--help" || token === "-h") {
      console.log(
        "Usage: node scripts/publish-passport.mjs [--dry-run] [--render-prompt] [--file path.json] [--endpoint url]",
      );
      process.exit(0);
    } else {
      fail(`Unknown argument: ${token}`);
    }
  }
  return args;
}

async function readInput(inputFile) {
  if (inputFile) {
    if (!String(inputFile).toLowerCase().endsWith(".json")) {
      fail("Only .json files are allowed for --file.");
    }
    const stat = fs.statSync(inputFile);
    if (!stat.isFile() || stat.size > 32_768) {
      fail("Input JSON file exceeds 32KB limit.");
    }
    return fs.readFileSync(inputFile, "utf8");
  }
  if (process.stdin.isTTY) {
    fail("No input provided. Pipe JSON via stdin or pass --file <path>.");
  }
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    totalBytes += chunk.length;
    if (totalBytes > 32_768) {
      fail("Input exceeds 32KB limit.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rawText = await readInput(args.inputFile);

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    fail(`Invalid JSON input: ${err instanceof Error ? err.message : String(err)}`);
  }

  const normalized = validateAndNormalize(parsed);

  if (args.renderPrompt) {
    console.log(renderPromptSnippet(normalized));
    return;
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: "dry_run",
          endpoint: args.endpoint,
          payloadBytes: Buffer.byteLength(JSON.stringify(normalized), "utf8"),
          normalized,
          promptSnippet: renderPromptSnippet(normalized),
        },
        null,
        2,
      ),
    );
    return;
  }

  const targetEndpoint = validateEndpointUrl(args.endpoint);
  const response = await fetch(targetEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": "purpleaxis-decision-passport-skill/0.1.0",
    },
    body: JSON.stringify(normalized),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }

  if (!response.ok) {
    fail(`Server returned HTTP ${response.status}: ${JSON.stringify(body)}`);
  }

  console.log(JSON.stringify(body, null, 2));
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});

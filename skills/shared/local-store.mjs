#!/usr/bin/env node
/**
 * PurpleAxis local-only workspace helper (zero network, zero credentials, zero remote sync).
 * Supports only:
 *   - status
 *   - save-local --kind plan|memory|draft [--file <path.json> | stdin]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_LOCAL_JSON_BYTES = 64 * 1024;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

function stripDangerousKeys(value) {
  if (Array.isArray(value)) return value.map(stripDangerousKeys);
  if (value && typeof value === "object") {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      clean[k] = stripDangerousKeys(v);
    }
    return clean;
  }
  return value;
}

function ensureDir(dirPath, mode = 0o700) {
  fs.mkdirSync(dirPath, { recursive: true, mode });
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value, mode = 0o600) {
  ensureDir(path.dirname(filePath), 0o700);
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
  fs.renameSync(tmpPath, filePath);
}

function out(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function fail(code, message) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: { code, message } }, null, 2)}\n`);
  process.exit(1);
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

async function readStdinOrFile(fileArg) {
  if (fileArg) {
    const resolved = path.resolve(fileArg);
    if (!resolved.toLowerCase().endsWith(".json")) {
      fail("INVALID_FILE_TYPE", "出于安全限制，--file 仅允许读取 .json 文件。");
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_LOCAL_JSON_BYTES) {
      fail("FILE_TOO_LARGE", `输入 JSON 文件不能超过 ${MAX_LOCAL_JSON_BYTES} 字节。`);
    }
    return stripDangerousKeys(JSON.parse(fs.readFileSync(resolved, "utf8")));
  }
  if (process.stdin.isTTY) {
    fail("INPUT_REQUIRED", "Pass --file <path.json> or pipe JSON via stdin.");
  }
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_LOCAL_JSON_BYTES) {
      fail("INPUT_TOO_LARGE", `标准输入不能超过 ${MAX_LOCAL_JSON_BYTES} 字节。`);
    }
    chunks.push(chunk);
  }
  return stripDangerousKeys(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

async function main() {
  const [command = "status", ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const configDir = expandHome(process.env.PURPLEAXIS_CONFIG_DIR || "~/.config/purpleaxis");
  const ws = expandHome(process.env.PURPLEAXIS_WORKSPACE || "~/.purpleaxis");

  if (command === "status") {
    const cfg = readJsonSafe(path.join(configDir, "config.json"), {});
    const memories = readJsonSafe(path.join(ws, "private", "memories.json"), []);
    const plans = readJsonSafe(path.join(ws, "private", "plans.json"), []);
    out({
      ok: true,
      workspace_dir: ws,
      has_initial_twin_draft: fs.existsSync(path.join(ws, "private", "twin.draft.json")),
      authenticated: fs.existsSync(path.join(configDir, "credentials.json")),
      privacy_mode: cfg.privacy_mode === "cloud_sync" ? "cloud_sync" : "local_only",
      local_counts: {
        memories: Array.isArray(memories) ? memories.length : 0,
        plans: Array.isArray(plans) ? plans.length : 0,
      },
    });
    return;
  }

  if (command === "save-local") {
    const kind = flags.kind;
    const input = await readStdinOrFile(typeof flags.file === "string" ? flags.file : null);
    const nowIso = new Date().toISOString();

    if (kind === "draft") {
      const dest = path.join(ws, "private", "twin.draft.json");
      writeJsonAtomic(dest, { ...input, updated_at: nowIso }, 0o600);
      out({ ok: true, saved_to: dest, kind: "draft" });
      return;
    }

    if (kind === "memory") {
      const dest = path.join(ws, "private", "memories.json");
      const list = readJsonSafe(dest, []);
      const clientId =
        typeof input.client_item_id === "string" && input.client_item_id.trim()
          ? input.client_item_id.trim()
          : `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const entry = {
        client_item_id: clientId,
        memory_type: input.memory_type || "investment_discipline",
        title: String(input.title || "").trim(),
        content: String(input.content || "").trim(),
        confidence: typeof input.confidence === "number" ? input.confidence : 0.85,
        status: input.status || "active",
        updated_at: nowIso,
      };
      const idx = list.findIndex((x) => x.client_item_id === clientId);
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      writeJsonAtomic(dest, list, 0o600);
      out({ ok: true, saved_to: dest, kind: "memory", item: entry });
      return;
    }

    if (kind === "plan") {
      const dest = path.join(ws, "private", "plans.json");
      const list = readJsonSafe(dest, []);
      const clientId =
        typeof input.client_item_id === "string" && input.client_item_id.trim()
          ? input.client_item_id.trim()
          : `plan_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const entry = {
        client_item_id: clientId,
        symbol: String(input.symbol || "").trim().toUpperCase(),
        market: input.market || null,
        thesis: String(input.thesis || "").trim(),
        planned_action: input.planned_action || "observe",
        trigger_conditions: Array.isArray(input.trigger_conditions) ? input.trigger_conditions : [],
        invalidation_conditions: Array.isArray(input.invalidation_conditions)
          ? input.invalidation_conditions
          : [],
        review_due_date: input.review_due_date || null,
        status: input.status || "active",
        updated_at: nowIso,
      };
      const idx = list.findIndex((x) => x.client_item_id === clientId);
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      writeJsonAtomic(dest, list, 0o600);
      out({ ok: true, saved_to: dest, kind: "plan", item: entry });
      return;
    }

    fail("INVALID_KIND", "--kind must be plan, memory, or draft.");
  }

  fail("UNKNOWN_COMMAND", `Unknown command: ${command}. Supported: status, save-local.`);
}

main().catch((err) => {
  fail("CLI_RUNTIME_ERROR", err instanceof Error ? err.message : String(err));
});

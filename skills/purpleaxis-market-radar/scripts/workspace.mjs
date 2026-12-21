/**
 * PurpleAxis shared local workspace library (zero network, zero dependencies, Node >= 18).
 *
 * Single source of truth for every skill script:
 *   - Workspace dir:   $PURPLEAXIS_HOME (legacy alias: $PURPLEAXIS_WORKSPACE), default ~/.purpleaxis
 *   - Config file:     <workspace>/config.json            (privacy mode, device id)
 *   - Credentials:     $PURPLEAXIS_CONFIG_DIR/credentials.json, default ~/.config/purpleaxis
 *                      (kept outside the workspace so it never lands in a synced cloud drive)
 *   - Plans/memories:  private/v2/state.json (legacy private/*.json are read-only)
 *
 * Edit this file in skills/shared/ only, then run `node skills/scripts/sync-cli.mjs`.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { journalKinds, validEntry, validLinks } from "./journal-schema.mjs";

export const PURPLEAXIS_SKILLS_VERSION = "2.0.0-alpha.10";
export const MAX_LOCAL_JSON_BYTES = 64 * 1024;

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const PLAN_ACTIONS = new Set(["observe", "add_in_batches", "reduce", "stop_review", "hold"]);
// Must match backend syncMemoryUploadItemSchema.memory_type.
export const MEMORY_TYPES = new Set([
  "focus_world",
  "risk_preference",
  "investment_discipline",
  "behavior_pattern",
  "ignored_item",
  "answer_style",
]);

export class CliError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

export function out(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

export function fail(code, message, extra = {}) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: { code, message, ...extra } }, null, 2)}\n`);
  process.exit(1);
}

export function runMain(main) {
  main().catch((err) => {
    if (err instanceof CliError) fail(err.code, err.message, err.extra);
    fail("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
  });
}

export function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function workspaceDir() {
  const raw = process.env.PURPLEAXIS_HOME || process.env.PURPLEAXIS_WORKSPACE;
  return raw ? path.resolve(expandHome(raw.trim())) : path.join(os.homedir(), ".purpleaxis");
}

export function credentialsDir() {
  const raw = process.env.PURPLEAXIS_CONFIG_DIR;
  return raw ? path.resolve(expandHome(raw.trim())) : path.join(os.homedir(), ".config", "purpleaxis");
}

export function configPath() {
  return path.join(workspaceDir(), "config.json");
}

export function credentialsPath() {
  return path.join(credentialsDir(), "credentials.json");
}

export function pendingConnectPath() {
  return path.join(credentialsDir(), "pending-connect.json");
}

export function stripDangerousKeys(value) {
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

function parseJsonText(text, label) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError("INVALID_JSON", `${label} 不是合法 JSON。`);
  }
}

export async function readStdinOrFile(fileArg) {
  if (fileArg) {
    const resolved = path.resolve(expandHome(String(fileArg)));
    if (!resolved.toLowerCase().endsWith(".json")) {
      throw new CliError("INVALID_FILE_TYPE", "出于安全限制，--file 仅允许读取 .json 文件。");
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_LOCAL_JSON_BYTES) {
      throw new CliError("FILE_TOO_LARGE", `输入 JSON 文件不能超过 ${MAX_LOCAL_JSON_BYTES} 字节。`);
    }
    return stripDangerousKeys(parseJsonText(fs.readFileSync(resolved, "utf8"), "--file"));
  }
  if (process.stdin.isTTY) {
    throw new CliError("INPUT_REQUIRED", "Pass --file <path.json> or pipe JSON via stdin.");
  }
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_LOCAL_JSON_BYTES) {
      throw new CliError("INPUT_TOO_LARGE", `标准输入不能超过 ${MAX_LOCAL_JSON_BYTES} 字节。`);
    }
    chunks.push(chunk);
  }
  return stripDangerousKeys(parseJsonText(Buffer.concat(chunks).toString("utf8"), "stdin"));
}

export function parseFlags(argv) {
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

/** Read-only view of config.json (never creates files). */
export function readConfig() {
  const cfg = readJsonSafe(configPath(), {}) || {};
  return {
    device_id: typeof cfg.device_id === "string" ? cfg.device_id : null,
    privacy_mode: cfg.privacy_mode === "cloud_sync" ? "cloud_sync" : "local_only",
    privacy_mode_explicit: Boolean(cfg.privacy_mode_explicit),
    api_origin: typeof cfg.api_origin === "string" ? cfg.api_origin : null,
    source_client: typeof cfg.source_client === "string" ? cfg.source_client : "unknown",
    last_synced_at: typeof cfg.last_synced_at === "string" ? cfg.last_synced_at : null,
  };
}

export function itemId(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.client_item_id === "string" && item.client_item_id) return item.client_item_id;
  if (typeof item.local_id === "string" && item.local_id) return item.local_id; // legacy pa-cli <= 1.0
  return null;
}

export function toStringList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v ?? "").trim()).filter(Boolean);
}

function charLen(s) {
  return Array.from(String(s ?? "")).length;
}

/** Converts a local plan into the server sync schema, or explains why it cannot be pushed. */
export function toSyncPlan(p) {
  const symbol = String(p.symbol ?? "").trim();
  const thesis = String(p.thesis ?? "").trim();
  if (charLen(symbol) < 1 || charLen(symbol) > 32) return { ok: false, reason: "symbol 需为 1~32 字" };
  if (charLen(thesis) < 4 || charLen(thesis) > 800) return { ok: false, reason: "thesis 需为 4~800 字" };
  const listOk = (arr) => arr.length <= 5 && arr.every((x) => charLen(x) >= 2 && charLen(x) <= 200);
  const triggers = toStringList(p.trigger_conditions);
  const invalidations = toStringList(p.invalidation_conditions);
  if (!listOk(triggers)) return { ok: false, reason: "trigger_conditions 最多 5 条，每条 2~200 字" };
  if (!listOk(invalidations)) return { ok: false, reason: "invalidation_conditions 最多 5 条，每条 2~200 字" };
  const due = p.review_due_date ? String(p.review_due_date) : null;
  if (due && !validDate(due)) return { ok: false, reason: "review_due_date 需为 YYYY-MM-DD" };
  return {
    ok: true,
    payload: {
      symbol,
      thesis,
      planned_action: PLAN_ACTIONS.has(p.planned_action) ? p.planned_action : "observe",
      trigger_conditions: triggers,
      invalidation_conditions: invalidations,
      // The legacy endpoint treats review_due_date as expiry. Keep local reminders local.
    },
  };
}

export function toSyncMemory(m) {
  const title = String(m.title ?? "").trim();
  const content = String(m.content ?? "").trim();
  if (charLen(title) < 2 || charLen(title) > 100) return { ok: false, reason: "title 需为 2~100 字" };
  if (charLen(content) < 4 || charLen(content) > 600) return { ok: false, reason: "content 需为 4~600 字" };
  return {
    ok: true,
    payload: {
      memory_type: MEMORY_TYPES.has(m.memory_type) ? m.memory_type : "investment_discipline",
      title,
      content,
    },
  };
}

// Missing files are the only fallback. A broken file must never seed an empty write.
export const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
export const v2Path = (name) => path.join(workspaceDir(), "private", "v2", name);
export const digest = (data) => createHash("sha256").update(data).digest("hex");
export const validDate = (date) =>
  typeof date === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;

function corrupt(file) {
  throw new CliError("WORKSPACE_CORRUPT", `${path.basename(file)} 内容损坏或格式不符。已保留原件，请检查备份。`);
}

function readFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("not a file");
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new CliError("WORKSPACE_UNREADABLE", `无法读取 ${path.basename(file)}，请检查文件和权限。`);
  }
}

function decode(bytes, file) {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    corrupt(file);
  }
}

export function readJsonSafe(file, fallback) {
  const bytes = readFile(file);
  if (bytes == null) return fallback;
  const value = decode(bytes, file);
  if (!isObject(value)) corrupt(file);
  return value;
}

export function draftKind(value) {
  if (value.schema_version === "onboarding-profile-v1") return "profile";
  if (value.schema_version === "decision-passport-v1") return "passport";
  return null;
}

export const current = (record) => record.versions.at(-1);
const legacyFiles = ["plans.json", "memories.json", "twin.draft.json"];
function legacySource() {
  const manifest = {};
  const files = new Map();
  for (const name of legacyFiles) {
    const bytes = readFile(path.join(workspaceDir(), "private", name));
    if (bytes !== null) {
      manifest[name] = digest(bytes);
      files.set(name, bytes);
    }
  }
  return { manifest, files };
}

function checkRecord(kind, data, file) {
  if (!isObject(data)) corrupt(file);
  if (data.status != null && !["active", "archived"].includes(data.status) && ["memory", "plan"].includes(kind))
    corrupt(file);
  if (
    kind === "plan" &&
    ((data.thesis != null && typeof data.thesis !== "string") ||
      ["trigger_conditions", "invalidation_conditions"].some((k) => data[k] != null && !Array.isArray(data[k])))
  )
    corrupt(file);
  if (kind === "plan" && (typeof data.symbol !== "string" || !data.symbol.trim())) corrupt(file);
  if (kind === "memory" && typeof data.content !== "string") corrupt(file);
  if (["profile", "passport"].includes(kind) && draftKind(data) !== kind) corrupt(file);
}

function fromLegacy(files) {
  const records = [];
  const ids = new Set();
  const isolated = [];
  for (const [name, bytes] of files) {
    const value = decode(bytes, name);
    const draft = name === "twin.draft.json";
    if (draft ? !isObject(value) : !Array.isArray(value)) corrupt(name);
    const kind = draft ? draftKind(value) : name === "plans.json" ? "plan" : "memory";
    if (!kind) {
      isolated.push({ file: name, reason: "unknown_draft" });
      continue;
    }
    for (const data of draft ? [value] : value) {
      checkRecord(kind, data, name);
      const id = draft
        ? kind
        : itemId(data) || `${kind === "plan" ? "plan" : "mem"}_${digest(JSON.stringify(data)).slice(0, 12)}`;
      if ((!draft && ["profile", "passport"].includes(id)) || ids.has(id))
        throw new CliError("DUPLICATE_LEGACY_ID", "旧记录编号重复，保留原件，需先核对。");
      ids.add(id);
      if (kind === "memory") {
        data.confirmed = false;
        data.direct_entry = false;
      }
      records.push({ kind, id, versions: [data] });
    }
  }
  return { records, isolated };
}

export function readWorkspace() {
  const { manifest, files } = legacySource();
  const saved = readJsonSafe(v2Path("state.json"), null);
  if (!saved) {
    if (readFile(v2Path("state.prev.json")) !== null) corrupt("state.json");
    const state = {
      schema_version: 2,
      generation: 0,
      legacy_manifest: manifest,
      receipts: [],
      ...fromLegacy(files),
    };
    return { mode: files.size ? "legacy" : "empty", state };
  }
  if (saved.schema_version !== 2)
    throw new CliError("UNSUPPORTED_VERSION", "本机数据版本不兼容，请先核对安装版本。");
  if (
    !Array.isArray(saved.records) ||
    !Array.isArray(saved.receipts) ||
    !Array.isArray(saved.isolated) ||
    !Number.isSafeInteger(saved.generation) ||
    saved.generation < 1 ||
    !isObject(saved.legacy_manifest) ||
    typeof saved.workspace_id !== "string"
  )
    corrupt("state.json");
  if (
    saved.receipts.some(
      (r) =>
        !isObject(r) ||
        typeof r.operation_id !== "string" ||
        typeof r.digest !== "string" ||
        !isObject(r.result) ||
        r.result.operation_id !== r.operation_id,
    )
  )
    corrupt("state.json");
  const ids = new Set();
  for (const record of saved.records) {
    if (
      !isObject(record) ||
      !["profile", "passport", "plan", "memory", ...journalKinds].includes(record.kind) ||
      typeof record.id !== "string" ||
      !record.id ||
      ids.has(record.id) ||
      !Array.isArray(record.versions) ||
      !record.versions.length
    )
      corrupt("state.json");
    if (["profile", "passport"].includes(record.kind) && record.id !== record.kind) corrupt("state.json");
    ids.add(record.id);
    for (const [i, version] of record.versions.entries()) {
      if (journalKinds.includes(record.kind)) {
        if (!validEntry(record.kind, version, record.versions[i - 1])) corrupt("state.json");
      } else checkRecord(record.kind, version, "state.json");
    }
  }
  if (!validLinks(saved.records)) corrupt("state.json");
  if (JSON.stringify(manifest) !== JSON.stringify(saved.legacy_manifest)) {
    throw new CliError("LEGACY_CHANGED", "旧版档案在导入后发生了变化，请先核对差异。两份数据均未覆盖。");
  }
  return { mode: "ready", state: saved };
}

export function listItems(kind, state = readWorkspace().state) {
  if (!["memory", "plan"].includes(kind)) throw new CliError("INVALID_KIND", "请选择 plan 或 memory。");
  return state.records
    .filter((r) => r.kind === kind)
    .map((r) => {
      const { local_id, ...data } = current(r);
      return { ...data, client_item_id: r.id, revision: r.versions.length };
    });
}

function todayLocal() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function localStatus({
  detail = false,
  symbol,
  market,
  strategy,
  today = todayLocal(),
  offset = "0",
} = {}) {
  if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)))
    throw new CliError("INVALID_OFFSET", "分页起点需要非负整数。");
  const start = Number(offset);
  if (!validDate(today)) throw new CliError("INVALID_DATE", "日期需为有效 YYYY-MM-DD。");
  const { state, mode } = readWorkspace();
  const plans = listItems("plan", state);
  const memories = listItems("memory", state);
  const cfg = readConfig();
  const active = plans.filter((p) => p.status !== "archived");
  const matches = active.filter(
    (p) =>
      (!symbol || p.symbol.toUpperCase() === String(symbol).toUpperCase()) &&
      (!market || p.market === market) &&
      (!strategy || p.strategy === strategy),
  );
  const due = (p) => validDate(p.review_due_date) && p.review_due_date <= today;
  const ordered = matches.sort(
    (a, b) =>
      Number(due(b)) - Number(due(a)) ||
      (due(a) ? a.review_due_date.localeCompare(b.review_due_date) : 0) ||
      String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")) ||
      a.client_item_id.localeCompare(b.client_item_id),
  );
  const profile = state.records.find((r) => r.kind === "profile");
  const passport = state.records.find((r) => r.kind === "passport");
  const activeMemories = memories
    .filter((m) => m.status !== "archived")
    .reverse()
    .sort((a, b) => Number(b.confirmed === true) - Number(a.confirmed === true));
  const ambiguous = Boolean(symbol && matches.length > 1);
  const status = {
    ok: true,
    skills_version: PURPLEAXIS_SKILLS_VERSION,
    workspace_state: mode,
    workspace_dir: workspaceDir(),
    generation: state.generation,
    isolated: state.isolated,
    has_initial_twin_draft: Boolean(profile || passport),
    has_passport: Boolean(passport),
    profile_revision: profile?.versions.length ?? 0,
    passport_revision: passport?.versions.length ?? 0,
    credential_present: Boolean(process.env.PURPLEAXIS_AGENT_TOKEN || fs.existsSync(credentialsPath())),
    privacy_mode: cfg.privacy_mode,
    last_synced_at: cfg.last_synced_at,
    journal_counts: Object.fromEntries(
      journalKinds.map((kind) => [kind, state.records.filter((r) => r.kind === kind).length]),
    ),
    local_counts: {
      memories: memories.length,
      plans: plans.length,
      unsynced_memories: activeMemories.filter((m) => !m.synced).length,
      unsynced_plans: active.filter((p) => !p.synced).length,
    },
    match: ambiguous ? "ambiguous" : matches.length ? "matched" : "none",
    matched_count: matches.length,
    due_count: matches.filter(due).length,
    truncated: matches.length > start + 10 || (detail && activeMemories.length > start + 20),
    next_plan_offset: matches.length > start + 10 ? start + 10 : null,
    next_memory_offset: detail && activeMemories.length > start + 20 ? start + 20 : null,
    active_plans: ordered.slice(start, start + 10).map((p) => ({
      client_item_id: p.client_item_id,
      revision: p.revision,
      symbol: p.symbol,
      market: p.market ?? null,
      strategy: p.strategy ?? null,
      planned_action: p.planned_action ?? null,
      review_due_date: p.review_due_date ?? null,
      review_due: due(p),
      ...(detail && !ambiguous
        ? {
            thesis: p.thesis,
            trigger_conditions: toStringList(p.trigger_conditions),
            invalidation_conditions: toStringList(p.invalidation_conditions),
          }
        : {}),
    })),
  };
  if (detail) {
    if (passport) {
      const data = current(passport);
      status.passport_observations = {
        confirmed: false,
        cognitive_blind_spots: toStringList(data.cognitive_blind_spots),
        candidate_rules: toStringList(data.personal_rules),
      };
    }
    if (profile) {
      const data = current(profile);
      status.profile = Object.fromEntries(
        ["goal", "primary_markets", "investment_horizon", "risk_tolerance", "focus_symbols_or_themes"]
          .filter((k) => k in data)
          .map((k) => [k, data[k]]),
      );
    }
    status.active_memories = activeMemories.slice(start, start + 20).map((m) => ({
      client_item_id: m.client_item_id,
      revision: m.revision,
      memory_type: m.memory_type,
      title: m.title,
      content: m.content,
      confirmed: m.confirmed === true,
    }));
  }
  return status;
}

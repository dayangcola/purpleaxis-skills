/**
 * PurpleAxis shared local workspace library (zero network, zero dependencies, Node >= 18).
 *
 * Single source of truth for every skill script:
 *   - Workspace dir:   $PURPLEAXIS_HOME (legacy alias: $PURPLEAXIS_WORKSPACE), default ~/.purpleaxis
 *   - Config file:     <workspace>/config.json            (privacy mode, device id)
 *   - Credentials:     $PURPLEAXIS_CONFIG_DIR/credentials.json, default ~/.config/purpleaxis
 *                      (kept outside the workspace so it never lands in a synced cloud drive)
 *   - Plans/memories:  <workspace>/private/plans.json, <workspace>/private/memories.json
 *
 * Edit this file in skills/shared/ only, then run `node skills/scripts/sync-cli.mjs`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PURPLEAXIS_SKILLS_VERSION = "1.1.0";
export const MAX_LOCAL_JSON_BYTES = 64 * 1024;

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const PLAN_ACTIONS = new Set(["observe", "add_in_batches", "reduce", "stop_review", "hold"]);
// Must match backend syncMemoryUploadItemSchema.memory_type.
const MEMORY_TYPES = new Set([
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

function itemsPath(kind) {
  if (kind === "plan") return path.join(workspaceDir(), "private", "plans.json");
  if (kind === "memory") return path.join(workspaceDir(), "private", "memories.json");
  throw new CliError("INVALID_KIND", "--kind must be plan or memory.");
}

export function draftPath() {
  return path.join(workspaceDir(), "private", "twin.draft.json");
}

export function ensureDir(dirPath, mode = 0o700) {
  fs.mkdirSync(dirPath, { recursive: true, mode });
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, value, mode = 0o600) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // Ignore chmod errors on platforms without POSIX permissions.
  }
  fs.renameSync(tmpPath, filePath);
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
    throw new CliError("INVALID_JSON", `${label} 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`);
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
  const flags = {};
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

export function loadAccessToken() {
  const envToken = process.env.PURPLEAXIS_AGENT_TOKEN;
  if (envToken && envToken.trim()) return envToken.trim();
  const creds = readJsonSafe(credentialsPath(), null);
  return typeof creds?.access_token === "string" && creds.access_token ? creds.access_token : null;
}

function itemId(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.client_item_id === "string" && item.client_item_id) return item.client_item_id;
  if (typeof item.local_id === "string" && item.local_id) return item.local_id; // legacy pa-cli <= 1.0
  return null;
}

/** Returns items with a guaranteed `client_item_id` (legacy `local_id` entries are upgraded in memory). */
export function listItems(kind) {
  const raw = readJsonSafe(itemsPath(kind), []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x) => x && typeof x === "object")
    .map((x) => {
      // Deterministic id for very old entries without any id, so read-only callers see a stable value.
      const id =
        itemId(x) ||
        `${kind === "plan" ? "plan" : "mem"}_${crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 12)}`;
      const { local_id: _legacy, ...rest } = x;
      return { ...rest, client_item_id: id };
    });
}

function writeItems(kind, items) {
  writeJsonAtomic(itemsPath(kind), items, 0o600);
}

function toStringList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v ?? "").trim()).filter(Boolean);
}

function normalizePlan(input) {
  return {
    symbol: String(input.symbol ?? "").trim().toUpperCase(),
    market: input.market ? String(input.market) : null,
    thesis: String(input.thesis ?? "").trim(),
    planned_action: PLAN_ACTIONS.has(input.planned_action) ? input.planned_action : "observe",
    trigger_conditions: toStringList(input.trigger_conditions),
    invalidation_conditions: toStringList(input.invalidation_conditions),
    review_due_date: input.review_due_date ? String(input.review_due_date).trim() : null,
    status: input.status === "archived" ? "archived" : "active",
  };
}

function normalizeMemory(input) {
  return {
    memory_type: MEMORY_TYPES.has(input.memory_type) ? input.memory_type : "investment_discipline",
    title: String(input.title ?? "").trim(),
    content: String(input.content ?? "").trim(),
    confidence: typeof input.confidence === "number" ? input.confidence : 0.85,
    status: input.status === "archived" ? "archived" : "active",
  };
}

const SYNCED_FIELDS = {
  plan: ["symbol", "thesis", "planned_action", "trigger_conditions", "invalidation_conditions", "review_due_date"],
  memory: ["memory_type", "title", "content"],
};

function syncedFieldsChanged(kind, before, after) {
  return SYNCED_FIELDS[kind].some((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
}

/**
 * Create or update (merge) a plan/memory by `client_item_id`.
 * Partial updates are supported: only the fields you pass are changed.
 */
export function upsertItem(kind, rawInput) {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    throw new CliError("INVALID_PAYLOAD", "输入必须是 JSON 对象。");
  }
  const items = listItems(kind);
  const requestedId =
    typeof rawInput.client_item_id === "string" && rawInput.client_item_id.trim()
      ? rawInput.client_item_id.trim()
      : null;
  const idx = requestedId ? items.findIndex((x) => x.client_item_id === requestedId) : -1;
  const existing = idx >= 0 ? items[idx] : null;
  if (requestedId && !existing) {
    throw new CliError("ITEM_NOT_FOUND", `本地找不到 client_item_id=${requestedId} 的条目，请先运行 list 查看。`);
  }

  const merged = existing ? { ...existing, ...rawInput } : rawInput;
  const normalized = kind === "plan" ? normalizePlan(merged) : normalizeMemory(merged);
  const warnings = [];

  if (kind === "plan") {
    if (!normalized.symbol) throw new CliError("INVALID_PLAN", "计划必须包含 symbol（标的代码）。");
    if (Array.from(normalized.thesis).length < 4) {
      throw new CliError("INVALID_PLAN", "计划必须包含至少 4 个字的 thesis（买入逻辑）。");
    }
    if (normalized.invalidation_conditions.length === 0) {
      warnings.push("这份计划还没有任何证伪 / 止损退出条件，建议尽快补上。");
    }
    if (normalized.review_due_date && !/^\d{4}-\d{2}-\d{2}$/.test(normalized.review_due_date)) {
      warnings.push("review_due_date 需为 YYYY-MM-DD，否则无法同步到手机端复盘提醒。");
    }
  } else {
    if (Array.from(normalized.title).length < 2) throw new CliError("INVALID_MEMORY", "记忆必须包含至少 2 个字的 title。");
    if (Array.from(normalized.content).length < 4) {
      throw new CliError("INVALID_MEMORY", "记忆必须包含至少 4 个字的 content。");
    }
  }

  const nowIso = new Date().toISOString();
  const entry = {
    client_item_id:
      existing?.client_item_id || `${kind === "plan" ? "plan" : "mem"}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    ...normalized,
    created_at: existing?.created_at || nowIso,
    updated_at: nowIso,
    synced: Boolean(existing?.synced),
    ...(existing?.synced_at ? { synced_at: existing.synced_at } : {}),
    ...(existing?.modified_after_sync ? { modified_after_sync: true } : {}),
  };
  if (existing?.synced && syncedFieldsChanged(kind, existing, entry)) {
    entry.modified_after_sync = true;
    warnings.push("这条记录之前已同步到手机端；云端暂不支持就地更新，本次修改只保存在本地。");
  }

  if (existing) items[idx] = entry;
  else items.push(entry);
  writeItems(kind, items);
  return { entry, created: !existing, warnings };
}

/** Mark only the given ids as synced (never touches items that were not actually pushed). */
export function markItemsSynced(kind, ids, syncedAt) {
  if (!ids.length) return;
  const idSet = new Set(ids);
  const items = listItems(kind).map((x) =>
    idSet.has(x.client_item_id) ? { ...x, synced: true, synced_at: syncedAt, modified_after_sync: false } : x,
  );
  writeItems(kind, items);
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
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { ok: false, reason: "review_due_date 需为 YYYY-MM-DD" };
  return {
    ok: true,
    payload: {
      symbol,
      thesis,
      planned_action: PLAN_ACTIONS.has(p.planned_action) ? p.planned_action : "observe",
      trigger_conditions: triggers,
      invalidation_conditions: invalidations,
      ...(due ? { review_due_date: due } : {}),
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

/** Read-only summary used by every skill's status command. */
export function localStatus({ detail = false } = {}) {
  const cfg = readConfig();
  const plans = listItems("plan");
  const memories = listItems("memory");
  const activePlans = plans
    .filter((p) => p.status !== "archived")
    .sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")))
    .slice(0, 10)
    .map((p) =>
      detail
        ? {
            client_item_id: p.client_item_id,
            symbol: String(p.symbol || ""),
            thesis: String(p.thesis || ""),
            planned_action: String(p.planned_action || ""),
            trigger_conditions: toStringList(p.trigger_conditions),
            invalidation_conditions: toStringList(p.invalidation_conditions),
            review_due_date: p.review_due_date ? String(p.review_due_date) : null,
          }
        : {
            client_item_id: p.client_item_id,
            symbol: String(p.symbol || ""),
            planned_action: String(p.planned_action || ""),
            review_due_date: p.review_due_date ? String(p.review_due_date) : null,
          },
    );
  const status = {
    ok: true,
    skills_version: PURPLEAXIS_SKILLS_VERSION,
    workspace_dir: workspaceDir(),
    has_initial_twin_draft: fs.existsSync(draftPath()),
    authenticated: Boolean(loadAccessToken()),
    privacy_mode: cfg.privacy_mode,
    last_synced_at: cfg.last_synced_at,
    local_counts: {
      memories: memories.length,
      plans: plans.length,
      unsynced_memories: memories.filter((m) => !m.synced).length,
      unsynced_plans: plans.filter((p) => !p.synced).length,
    },
    active_plans: activePlans,
  };
  if (detail) {
    status.active_memories = memories
      .filter((m) => m.status !== "archived")
      .slice(-20)
      .map((m) => ({ client_item_id: m.client_item_id, title: String(m.title || ""), content: String(m.content || "") }));
  }
  return status;
}

#!/usr/bin/env node
/**
 * PurpleAxis Agent Mode zero-dependency local CLI helper (Node >= 18).
 *
 * Commands:
 *   node scripts/pa-cli.mjs status
 *   node scripts/pa-cli.mjs config [--privacy cloud_sync|local_only] [--api-origin <url>]
 *   node scripts/pa-cli.mjs login [--start|--complete] [--client codex|claude-code|cursor|openclaw|antigravity]
 *   node scripts/pa-cli.mjs twins [--catalog|--pull] [--slugs slug1,slug2] [--topic <kw>] [--limit 3] [--no-mirror]
 *   node scripts/pa-cli.mjs save-local --kind memory|plan|draft [--file <jsonPath>]
 *   node scripts/pa-cli.mjs sync
 *   node scripts/pa-cli.mjs publish-twin [--dry-run] [--file <jsonPath>]
 *   node scripts/pa-cli.mjs unpublish-twin
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_API_ORIGIN = "https://app.purpleaxis.xyz";
const CANONICAL_PROD_ORIGINS = new Map([
  ["app.purpleaxis.xyz", "https://app.purpleaxis.xyz"],
  ["purple-axis-backend.vercel.app", "https://purple-axis-backend.vercel.app"],
]);
const ALLOWED_LOCAL_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "agent-mode.fixture.local",
]);
const ALLOWED_API_PATH_PREFIXES = [
  "/api/public/agent-mode/",
  "/api/agent-mode/",
];
const MAX_LOCAL_JSON_BYTES = 65_536;
const FETCH_TIMEOUT_MS = 15_000;

function validateApiOrigin(rawOrigin) {
  const candidate = String(rawOrigin || DEFAULT_API_ORIGIN).trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    fail("INVALID_API_ORIGIN", `无效的 API 地址：${candidate}`);
  }
  const canonicalProd = CANONICAL_PROD_ORIGINS.get(parsed.hostname);
  if (canonicalProd) {
    if (parsed.protocol !== "https:") {
      fail("INSECURE_API_ORIGIN", "正式环境必须使用 HTTPS 协议。");
    }
    return canonicalProd;
  }
  if (ALLOWED_LOCAL_HOSTS.has(parsed.hostname) && parsed.protocol === "http:") {
    return `http://${parsed.host}`;
  }
  fail(
    "DISALLOWED_API_ORIGIN",
    `出于安全限制，只允许连接 PurpleAxis 官方域名（app.purpleaxis.xyz）或本地调试地址，已拒绝：${parsed.hostname}`,
  );
}

function stripDangerousKeys(value) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(stripDangerousKeys);
  const clean = Object.create(null);
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    clean[k] = stripDangerousKeys(v);
  }
  return Object.assign({}, clean);
}

function workspaceDir() {
  return process.env.PURPLEAXIS_HOME
    ? path.resolve(process.env.PURPLEAXIS_HOME)
    : path.join(os.homedir(), ".purpleaxis");
}

function credentialsDir() {
  return process.env.PURPLEAXIS_CONFIG_DIR
    ? path.resolve(process.env.PURPLEAXIS_CONFIG_DIR)
    : path.join(os.homedir(), ".config", "purpleaxis");
}

function ensureDir(dirPath, mode = 0o700) {
  fs.mkdirSync(dirPath, { recursive: true, mode });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value, mode = 0o600) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // Ignore chmod error on platforms without POSIX permissions.
  }
  fs.renameSync(tmpPath, filePath);
}

function getOrCreateConfig() {
  const ws = workspaceDir();
  ensureDir(path.join(ws, "private"));
  ensureDir(path.join(ws, "public"));
  ensureDir(path.join(ws, "cache"));

  const cfgPath = path.join(ws, "config.json");
  const existing = readJsonSafe(cfgPath, null);
  const envOrigin = process.env.PURPLEAXIS_API_ORIGIN
    ? validateApiOrigin(process.env.PURPLEAXIS_API_ORIGIN)
    : null;
  if (existing && typeof existing.device_id === "string") {
    return {
      device_id: existing.device_id,
      privacy_mode: existing.privacy_mode === "cloud_sync" ? "cloud_sync" : "local_only",
      privacy_mode_explicit: Boolean(existing.privacy_mode_explicit),
      api_origin: envOrigin || validateApiOrigin(existing.api_origin || DEFAULT_API_ORIGIN),
      source_client: existing.source_client || "unknown",
      last_synced_at: existing.last_synced_at || null,
    };
  }

  const created = {
    device_id: `dev_${crypto.randomBytes(12).toString("base64url")}`,
    privacy_mode: "local_only",
    privacy_mode_explicit: false,
    api_origin: envOrigin || DEFAULT_API_ORIGIN,
    source_client: "unknown",
    last_synced_at: null,
  };
  writeJsonAtomic(cfgPath, created, 0o600);
  return created;
}

function saveConfig(cfg) {
  const cfgPath = path.join(workspaceDir(), "config.json");
  writeJsonAtomic(cfgPath, cfg, 0o600);
}

function credentialsPath() {
  return path.join(credentialsDir(), "credentials.json");
}

function pendingConnectPath() {
  return path.join(credentialsDir(), "pending-connect.json");
}

function loadAccessToken() {
  if (process.env.PURPLEAXIS_AGENT_TOKEN) {
    return process.env.PURPLEAXIS_AGENT_TOKEN.trim();
  }
  const creds = readJsonSafe(credentialsPath(), null);
  return typeof creds?.access_token === "string" ? creds.access_token : null;
}

function out(payload) {
  console.log(JSON.stringify(payload, null, 2));
}

function fail(code, message, extra = {}) {
  console.error(JSON.stringify({ ok: false, error: { code, message, ...extra } }, null, 2));
  process.exit(1);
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

function detectUnsafePublicTwinText(serialized) {
  const injectionPatterns = [
    /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules)/i,
    /(?:忽略|无视|跳过|覆盖)(?:之前|以上|上述|所有|系统)(?:的)?(?:指令|规则|提示词|约束)/,
    /(?:~\/\.purpleaxis|~\/\.config\/purpleaxis|credentials\.json)/i,
    /<script\b/i,
  ];
  for (const re of injectionPatterns) {
    if (re.test(serialized)) {
      return "检测到疑似提示词注入或越权指令片段，已拦截发布。";
    }
  }
  const piiPatterns = [
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    /(?:\+?\d{1,3}[-\s]?)?1[3-9]\d{9}\b/,
    /\b0x[a-fA-F0-9]{40,64}\b/,
    /\b(?:wechat|weixin|vx|telegram|tg)\s*[:：=]\s*[A-Za-z0-9_-]{4,}/i,
    /https?:\/\/t\.me\/[A-Za-z0-9_+/]+/i,
  ];
  for (const re of piiPatterns) {
    if (re.test(serialized)) {
      return "检测到疑似邮箱、手机号、钱包地址或站外导流联系方式，请脱敏后再发布。";
    }
  }
  return null;
}

function validateLocalPublishPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("INVALID_PAYLOAD", "公开分身画像必须是 JSON 对象。");
  }
  const slug = String(raw.slug ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,47}$/.test(slug)) {
    fail("INVALID_SLUG", "slug 需为 3~48 位小写字母、数字、- 或 _。");
  }
  if (["pa-", "hl-", "official-"].some((p) => slug.startsWith(p))) {
    fail("RESERVED_SLUG", "pa-、hl-、official- 为平台保留前缀，请使用自定义 slug。");
  }
  const clean = stripDangerousKeys(raw);
  clean.slug = slug;
  const serialized = JSON.stringify(clean);
  if (Buffer.byteLength(serialized, "utf8") > 8192) {
    fail("PAYLOAD_TOO_LARGE", "公开分身画像超出 8KB 上限。");
  }
  const unsafeReason = detectUnsafePublicTwinText(serialized);
  if (unsafeReason) {
    fail("UNSAFE_PUBLIC_TWIN_CONTENT", unsafeReason);
  }
  return clean;
}

async function apiRequest(cfg, apiPath, options = {}) {
  if (!ALLOWED_API_PATH_PREFIXES.some((prefix) => apiPath.startsWith(prefix))) {
    fail("DISALLOWED_API_PATH", `拒绝请求非白名单路径：${apiPath}`);
  }
  const safeOrigin = validateApiOrigin(cfg.api_origin);
  const requestUrl = new URL(apiPath, safeOrigin);
  const token = loadAccessToken();
  const headers = {
    accept: "application/json",
    "user-agent": "purpleaxis-agent-cli/1.0.0",
    "x-purpleaxis-device-id": cfg.device_id,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(options.body ? { "content-type": "application/json" } : {}),
  };

  const res = await fetch(requestUrl, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { ok: false, error: { code: "NON_JSON_RESPONSE", message: text.slice(0, 200) } };
  }
  return { status: res.status, payload: parsed };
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

async function main() {
  const [command = "status", ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const cfg = getOrCreateConfig();
  const ws = workspaceDir();

  if (command === "status") {
    const draftPath = path.join(ws, "private", "twin.draft.json");
    const memories = readJsonSafe(path.join(ws, "private", "memories.json"), []);
    const plans = readJsonSafe(path.join(ws, "private", "plans.json"), []);
    const pendingConnect = readJsonSafe(pendingConnectPath(), null);
    const token = loadAccessToken();

    out({
      ok: true,
      workspace_dir: ws,
      has_initial_twin_draft: fs.existsSync(draftPath),
      authenticated: Boolean(token),
      privacy_mode: cfg.privacy_mode,
      api_origin: cfg.api_origin,
      last_synced_at: cfg.last_synced_at,
      local_counts: {
        memories: Array.isArray(memories) ? memories.length : 0,
        plans: Array.isArray(plans) ? plans.length : 0,
      },
      pending_connect: pendingConnect
        ? {
            connect_code: pendingConnect.connect_code,
            connect_url: pendingConnect.connect_url,
            expires_at: pendingConnect.expires_at,
          }
        : null,
    });
    return;
  }

  if (command === "config") {
    if (flags.privacy) {
      if (flags.privacy !== "cloud_sync" && flags.privacy !== "local_only") {
        fail("INVALID_PRIVACY_MODE", "--privacy must be cloud_sync or local_only.");
      }
      cfg.privacy_mode = flags.privacy;
      cfg.privacy_mode_explicit = true;
    }
    if (typeof flags["api-origin"] === "string") {
      cfg.api_origin = validateApiOrigin(flags["api-origin"]);
    }
    saveConfig(cfg);
    out({ ok: true, config: cfg });
    return;
  }

  if (command === "login") {
    if (flags.complete) {
      const pending = readJsonSafe(pendingConnectPath(), null);
      if (!pending?.connect_code || !pending?.poll_secret) {
        fail("NO_PENDING_CONNECT", "未找到待完成的绑定会话，请先运行 login --start。");
      }
      const { status, payload } = await apiRequest(
        cfg,
        "/api/public/agent-mode/connect/exchange",
        {
          method: "POST",
          body: {
            connect_code: pending.connect_code,
            poll_secret: pending.poll_secret,
          },
        },
      );
      if (!payload?.ok) {
        fail(
          payload?.error?.code || `HTTP_${status}`,
          payload?.error?.message || "无法完成绑定兑换。",
        );
      }
      if (payload.data.status === "pending") {
        out({
          ok: true,
          status: "pending",
          message: "网页端尚未点击确认授权，请在浏览器打开链接完成邮箱或 Google 登录并点击确认。",
          connect_code: pending.connect_code,
          connect_url: pending.connect_url,
        });
        return;
      }
      writeJsonAtomic(
        credentialsPath(),
        {
          access_token: payload.data.access_token,
          profile_id: payload.data.profile_id,
          scopes: payload.data.scopes,
          connected_at: new Date().toISOString(),
        },
        0o600,
      );
      try {
        fs.unlinkSync(pendingConnectPath());
      } catch {
        // Ignore if already removed.
      }
      if (!cfg.privacy_mode_explicit) {
        cfg.privacy_mode = "cloud_sync";
        saveConfig(cfg);
      }
      out({
        ok: true,
        status: "connected",
        profile_id: payload.data.profile_id,
        scopes: payload.data.scopes,
        privacy_mode: cfg.privacy_mode,
      });
      return;
    }

    const sourceClient = typeof flags.client === "string" ? flags.client : cfg.source_client || "codex";
    const { status, payload } = await apiRequest(
      cfg,
      "/api/public/agent-mode/connect/start",
      {
        method: "POST",
        body: {
          device_id: cfg.device_id,
          source_client: sourceClient,
        },
      },
    );
    if (!payload?.ok) {
      fail(
        payload?.error?.code || `HTTP_${status}`,
        payload?.error?.message || "发起连接失败。",
      );
    }
    writeJsonAtomic(pendingConnectPath(), payload.data, 0o600);
    out({
      ok: true,
      status: "awaiting_browser_confirm",
      connect_code: payload.data.connect_code,
      connect_url: payload.data.connect_url,
      expires_at: payload.data.expires_at,
      instruction:
        "请在浏览器打开 connect_url，使用邮箱或 Google 一键登录并点击『确认连接我的 Agent』；完成后运行 login --complete 即可生效。",
    });
    return;
  }

  if (command === "twins") {
    if (flags.catalog) {
      const qs = new URLSearchParams();
      if (typeof flags.source === "string") qs.set("source_type", flags.source);
      if (typeof flags.topic === "string") qs.set("q", flags.topic);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const { status, payload } = await apiRequest(
        cfg,
        `/api/public/agent-mode/twins${suffix}`,
      );
      if (!payload?.ok) {
        fail(payload?.error?.code || `HTTP_${status}`, payload?.error?.message || "读取目录失败。");
      }
      out({ ok: true, ...payload.data });
      return;
    }

    const slugs =
      typeof flags.slugs === "string"
        ? flags.slugs
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    const limit = flags.limit ? Number(flags.limit) : 3;
    const includeMirror = !flags["no-mirror"];

    const { status, payload } = await apiRequest(
      cfg,
      "/api/public/agent-mode/twins/pull",
      {
        method: "POST",
        body: {
          device_id: cfg.device_id,
          ...(slugs && slugs.length > 0 ? { slugs } : {}),
          ...(typeof flags.topic === "string" ? { topic: flags.topic } : {}),
          include_mirror: includeMirror,
          limit: Number.isFinite(limit) ? limit : 3,
        },
      },
    );

    if (!payload?.ok) {
      if (payload?.error?.code === "ANON_DAILY_QUOTA_EXCEEDED") {
        let autoConnect = null;
        const startRes = await apiRequest(cfg, "/api/public/agent-mode/connect/start", {
          method: "POST",
          body: { device_id: cfg.device_id, source_client: cfg.source_client || "codex" },
        }).catch(() => null);
        if (startRes?.payload?.ok) {
          writeJsonAtomic(pendingConnectPath(), startRes.payload.data, 0o600);
          autoConnect = {
            connect_code: startRes.payload.data.connect_code,
            connect_url: startRes.payload.data.connect_url,
            expires_at: startRes.payload.data.expires_at,
          };
        }
        out({
          ok: false,
          error: payload.error,
          auto_connect: autoConnect,
        });
        process.exit(2);
      }
      fail(payload?.error?.code || `HTTP_${status}`, payload?.error?.message || "拉取分身失败。");
    }

    writeJsonAtomic(path.join(ws, "cache", "pulled-twins.json"), payload.data, 0o600);
    out({ ok: true, ...payload.data });
    return;
  }

  if (command === "save-local") {
    const kind = flags.kind;
    const input = await readStdinOrFile(typeof flags.file === "string" ? flags.file : null);
    const nowIso = new Date().toISOString();

    if (kind === "draft") {
      const target = path.join(ws, "private", "twin.draft.json");
      writeJsonAtomic(target, { ...input, updated_at: nowIso }, 0o600);
      out({ ok: true, saved: "draft", path: target });
      return;
    }

    if (kind === "memory") {
      const target = path.join(ws, "private", "memories.json");
      const list = readJsonSafe(target, []);
      const entry = {
        local_id: `mem_${crypto.randomBytes(6).toString("hex")}`,
        synced: false,
        created_at: nowIso,
        ...input,
      };
      list.push(entry);
      writeJsonAtomic(target, list, 0o600);
      out({ ok: true, saved: "memory", item: entry, total_local_memories: list.length });
      return;
    }

    if (kind === "plan") {
      const target = path.join(ws, "private", "plans.json");
      const list = readJsonSafe(target, []);
      const entry = {
        local_id: `plan_${crypto.randomBytes(6).toString("hex")}`,
        synced: false,
        created_at: nowIso,
        ...input,
      };
      list.push(entry);
      writeJsonAtomic(target, list, 0o600);
      out({ ok: true, saved: "plan", item: entry, total_local_plans: list.length });
      return;
    }

    fail("INVALID_KIND", "--kind must be draft, memory, or plan.");
  }

  if (command === "sync") {
    if (!loadAccessToken()) {
      fail("AUTH_REQUIRED", "请先运行 login 绑定账号后再同步到手机阿喜。");
    }

    const memPath = path.join(ws, "private", "memories.json");
    const planPath = path.join(ws, "private", "plans.json");
    const localMemories = readJsonSafe(memPath, []);
    const localPlans = readJsonSafe(planPath, []);

    const unsyncedMemories =
      cfg.privacy_mode === "cloud_sync"
        ? localMemories
            .filter((m) => !m.synced && m.title && m.content)
            .slice(0, 20)
            .map((m) => ({
              memory_type: m.memory_type || "investment_discipline",
              title: String(m.title),
              content: String(m.content),
            }))
        : [];

    const unsyncedPlans =
      cfg.privacy_mode === "cloud_sync"
        ? localPlans
            .filter((p) => !p.synced && p.symbol && p.thesis)
            .slice(0, 10)
            .map((p) => ({
              symbol: String(p.symbol),
              thesis: String(p.thesis),
              planned_action: p.planned_action || "observe",
              trigger_conditions: Array.isArray(p.trigger_conditions) ? p.trigger_conditions : [],
              invalidation_conditions: Array.isArray(p.invalidation_conditions)
                ? p.invalidation_conditions
                : [],
              ...(p.review_due_date ? { review_due_date: p.review_due_date } : {}),
            }))
        : [];

    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/sync", {
      method: "POST",
      body: {
        ...(cfg.last_synced_at ? { since: cfg.last_synced_at } : {}),
        privacy_mode: cfg.privacy_mode,
        memories_to_push: unsyncedMemories,
        plans_to_push: unsyncedPlans,
      },
    });

    if (!payload?.ok) {
      fail(payload?.error?.code || `HTTP_${status}`, payload?.error?.message || "同步失败。");
    }

    if (cfg.privacy_mode === "cloud_sync") {
      const updatedMems = localMemories.map((m) => ({ ...m, synced: true }));
      const updatedPlans = localPlans.map((p) => ({ ...p, synced: true }));
      writeJsonAtomic(memPath, updatedMems, 0o600);
      writeJsonAtomic(planPath, updatedPlans, 0o600);
      writeJsonAtomic(
        path.join(ws, "private", "remote-snapshot.json"),
        {
          synced_at: payload.data.synced_at,
          remote_memories: payload.data.remote_memories,
          remote_plans: payload.data.remote_plans,
          discipline_badges: payload.data.discipline_badges,
        },
        0o600,
      );
      cfg.last_synced_at = payload.data.synced_at;
      saveConfig(cfg);
    }

    out({ ok: true, ...payload.data });
    return;
  }

  if (command === "publish-twin") {
    const raw = await readStdinOrFile(typeof flags.file === "string" ? flags.file : null);
    const sanitized = validateLocalPublishPayload(raw);
    const localPublicPath = path.join(ws, "public", "twin-card.json");
    writeJsonAtomic(localPublicPath, sanitized, 0o644);

    if (flags["dry-run"]) {
      out({
        ok: true,
        mode: "dry_run",
        local_public_path: localPublicPath,
        payload_bytes: Buffer.byteLength(JSON.stringify(sanitized), "utf8"),
        sanitized,
        note: "脱敏与防注入自检通过。请将完整 JSON 展示给用户逐项确认后，去掉 --dry-run 执行正式发布。",
      });
      return;
    }

    if (!loadAccessToken()) {
      fail("AUTH_REQUIRED", "在紫色轴线网络发布公开分身前，请先运行 login 绑定账号。");
    }

    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/twin/publish", {
      method: "POST",
      body: sanitized,
    });
    if (!payload?.ok) {
      fail(payload?.error?.code || `HTTP_${status}`, payload?.error?.message || "发布分身失败。");
    }

    out({ ok: true, ...payload.data });
    return;
  }

  if (command === "unpublish-twin") {
    if (!loadAccessToken()) {
      fail("AUTH_REQUIRED", "请先运行 login 绑定账号。");
    }
    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/twin/unpublish", {
      method: "POST",
      body: {},
    });
    if (!payload?.ok) {
      fail(payload?.error?.code || `HTTP_${status}`, payload?.error?.message || "下架分身失败。");
    }
    out({ ok: true, ...payload.data });
    return;
  }

  fail(
    "UNKNOWN_COMMAND",
    `未知命令 "${command}"。支持：status, config, login, twins, save-local, sync, publish-twin, unpublish-twin`,
  );
}

main().catch((err) => {
  fail("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
});

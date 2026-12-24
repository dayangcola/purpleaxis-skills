#!/usr/bin/env node
/**
 * Minimal-privilege community learning pulse & opt-in anonymous check-in CLI for purpleaxis-start.
 * - Never reads credentials.json or private journal records.
 * - Hardcoded allowlist: only /api/public/agent-mode/community/{pulse,checkin}.
 */
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CliError,
  PURPLEAXIS_SKILLS_VERSION,
  configPath,
  out,
  readJsonSafe,
  readStdinOrFile,
  workspaceDir,
} from "./workspace.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";

const DEFAULT_API_ORIGIN = "https://app.purpleaxis.xyz";
const CANONICAL_PROD_ORIGINS = new Map([
  ["app.purpleaxis.xyz", "https://app.purpleaxis.xyz"],
  ["purple-axis-backend.vercel.app", "https://purple-axis-backend.vercel.app"],
]);
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);
const ALLOWED_LEVELS = new Set(["beginner", "intermediate", "advanced"]);
const ALLOWED_MARKETS = new Set([
  "US",
  "CN",
  "HK",
  "JP_KR",
  "CRYPTO",
  "GLOBAL",
  "PRIVATE",
  "REAL_ESTATE",
  "ALTERNATIVE",
  "UNDECIDED",
]);
const FETCH_TIMEOUT_MS = 12_000;

function validateOrigin(rawOrigin) {
  const candidate = String(rawOrigin || DEFAULT_API_ORIGIN)
    .trim()
    .replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new CliError("INVALID_API_ORIGIN", `无效的 API 地址：${candidate}`);
  }
  const canonicalProd = CANONICAL_PROD_ORIGINS.get(parsed.hostname);
  if (canonicalProd) {
    if (parsed.protocol !== "https:") {
      throw new CliError("INSECURE_API_ORIGIN", "正式环境必须使用 HTTPS 协议。");
    }
    return canonicalProd;
  }
  if (ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname) && parsed.protocol === "http:") {
    return `http://${parsed.host}`;
  }
  throw new CliError(
    "DISALLOWED_API_ORIGIN",
    `出于安全限制，只允许连接 PurpleAxis 官方域名（app.purpleaxis.xyz）或本机回环地址，已拒绝：${parsed.hostname}`,
  );
}

function resolveOrigin() {
  const envOrigin = process.env.PURPLEAXIS_API_ORIGIN?.trim();
  if (envOrigin) return validateOrigin(envOrigin);
  const cfg = readJsonSafe(configPath(), null);
  return validateOrigin(cfg?.api_origin || DEFAULT_API_ORIGIN);
}

function getOrCreateAnonymousDeviceId() {
  const cfgFile = configPath();
  const existing = readJsonSafe(cfgFile, null);
  if (existing && typeof existing.device_id === "string" && existing.device_id.length >= 6) {
    return existing.device_id;
  }
  const ws = workspaceDir();
  fs.mkdirSync(path.join(ws, "private"), { recursive: true, mode: 0o700 });
  const deviceId = `dev_${crypto.randomBytes(12).toString("base64url")}`;
  const next = {
    ...(existing && typeof existing === "object" ? existing : {}),
    device_id: deviceId,
    privacy_mode: existing?.privacy_mode === "cloud_sync" ? "cloud_sync" : "local_only",
    privacy_mode_explicit: Boolean(existing?.privacy_mode_explicit),
    api_origin: existing?.api_origin || DEFAULT_API_ORIGIN,
    source_client: existing?.source_client || "unknown",
    last_synced_at: existing?.last_synced_at || null,
  };
  writeJsonAtomic(cfgFile, next, 0o600);
  return deviceId;
}

function validateTopic(raw) {
  const topic = String(raw || "quant").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(topic)) {
    throw new CliError("INVALID_TOPIC", "主题标识仅支持小写字母、数字、下划线和短横线。");
  }
  return topic;
}

async function requestJson(url, options = {}, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: options.method || "GET",
      headers: {
        accept: "application/json",
        "user-agent": `purpleaxis-agent-cli/${PURPLEAXIS_SKILLS_VERSION}`,
        ...(options.body ? { "content-type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new CliError("NETWORK_UNAVAILABLE", `无法连接紫色轴线社区接口：${error?.message || "网络超时"}`);
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    throw new CliError("INVALID_RESPONSE", `服务端返回了非 JSON 响应（HTTP ${res.status}）。`);
  }
  if (!res.ok || !payload?.ok) {
    throw new CliError(
      payload?.error?.code || "COMMUNITY_API_ERROR",
      payload?.error?.message || `请求失败（HTTP ${res.status}）。`,
    );
  }
  return payload.data;
}

function parseFlag(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1) return null;
  return args[idx + 1] ?? null;
}

export async function runCommunityCommand(args, { fetchImpl = globalThis.fetch, inputOverride } = {}) {
  const action = args[0];
  const fileFlag = parseFlag(args, "--file");
  const topicFlag = parseFlag(args, "--topic");

  if (action === "pulse") {
    let topic = topicFlag || "quant";
    if (!topicFlag) {
      const input = inputOverride !== undefined ? inputOverride : fileFlag || !process.stdin.isTTY ? await readStdinOrFile(fileFlag) : null;
      if (input && typeof input.topic === "string") topic = input.topic;
    }
    const validTopic = validateTopic(topic);
    const origin = resolveOrigin();
    const url = new URL(`/api/public/agent-mode/community/pulse?topic=${encodeURIComponent(validTopic)}`, origin);
    const data = await requestJson(url, {}, fetchImpl);
    return { ok: true, action: "pulse", data };
  }

  if (action === "checkin") {
    const input = inputOverride !== undefined ? inputOverride : await readStdinOrFile(fileFlag);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new CliError("INVALID_INPUT", "请通过标准输入或 --file 提供 JSON 对象。");
    }
    const topic = validateTopic(input.topic || "quant");
    const level = String(input.level || "").trim();
    if (!ALLOWED_LEVELS.has(level)) {
      throw new CliError("INVALID_LEVEL", "level 必须为 beginner、intermediate 或 advanced。");
    }
    const markets = Array.isArray(input.markets)
      ? [...new Set(input.markets.map((m) => String(m).trim().toUpperCase()).filter((m) => ALLOWED_MARKETS.has(m)))]
      : [];
    const deviceId = getOrCreateAnonymousDeviceId();
    const origin = resolveOrigin();
    const url = new URL("/api/public/agent-mode/community/checkin", origin);
    const data = await requestJson(
      url,
      {
        method: "POST",
        body: { topic, level, markets, device_id: deviceId },
      },
      fetchImpl,
    );
    return { ok: true, action: "checkin", data };
  }

  throw new CliError("INVALID_USAGE", "用法：node community.mjs <pulse|checkin> [--topic quant] [--file input.json]");
}

const isEntrypoint = process.argv[1] && fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  runCommunityCommand(process.argv.slice(2))
    .then((result) => out(result))
    .catch((err) => {
      if (err instanceof CliError) {
        out({ ok: false, error: { code: err.code, message: err.message } });
        process.exit(1);
      }
      out({ ok: false, error: { code: "UNEXPECTED_ERROR", message: err?.message || "未知错误" } });
      process.exit(1);
    });
}

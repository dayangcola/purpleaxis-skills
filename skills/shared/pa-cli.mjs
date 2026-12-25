#!/usr/bin/env node
/**
 * PurpleAxis Agent Mode zero-dependency local CLI helper (Node >= 18).
 *
 * Commands:
 *   node scripts/pa-cli.mjs status [--detail]
 *   node scripts/pa-cli.mjs config [--privacy cloud_sync|local_only]
 *   node scripts/pa-cli.mjs login [--start|--complete] [--client codex|claude-code|cursor|openclaw|antigravity|unknown]
 *   node scripts/pa-cli.mjs twins [--catalog|--pull] [--slugs slug1,slug2] [--topic <kw>] [--limit 3] [--mirror]
 *   node scripts/pa-cli.mjs list --kind plan|memory
 *   node scripts/pa-cli.mjs save-local --kind memory|plan|draft [--file <jsonPath>]   (update requires expected_revision)
 *   node scripts/pa-cli.mjs upgrade [--confirm <source_digest>]
 *   node scripts/pa-cli.mjs history --id <id>
 *   node scripts/pa-cli.mjs sync
 *   node scripts/pa-cli.mjs publish-twin [--dry-run] [--file <jsonPath>]
 *   node scripts/pa-cli.mjs unpublish-twin
 *
 * Network: only https://app.purpleaxis.xyz (or loopback for local development), only /api/(public/)agent-mode/ paths.
 * Local paths follow skills/shared/workspace.mjs.
 */

import fs from "node:fs";
import path from "node:path";

import {
  CliError,
  configPath,
  credentialsPath,
  listItems,
  localStatus,
  out,
  parseFlags,
  pendingConnectPath,
  readJsonSafe,
  readStdinOrFile,
  runMain,
  toSyncMemory,
  toSyncPlan,
  workspaceDir,
} from "./workspace.mjs";

import { checkSyncSource, localCommand, markSynced } from "./workspace-write.mjs";

import { writeJsonAtomic } from "./atomic-file.mjs";
import { DEFAULT_API_ORIGIN, apiRequest, apiFail, loadAccessToken, getOrCreateConfig, commandTwins } from "./agent-client.mjs";

const SYNC_MEMORY_BATCH = 20;
const SYNC_PLAN_BATCH = 10;
const SOURCE_CLIENTS = new Set(["codex", "claude-code", "cursor", "openclaw", "antigravity", "unknown"]);

function saveConfig(cfg) {
  // Never persist an env-only override origin; keep whatever (validated) origin the file already had.
  const persisted = { ...cfg };
  if (process.env.PURPLEAXIS_API_ORIGIN) {
    const prev = readJsonSafe(configPath(), {}) || {};
    persisted.api_origin = typeof prev.api_origin === "string" ? prev.api_origin : DEFAULT_API_ORIGIN;
  }
  writeJsonAtomic(configPath(), persisted, 0o600);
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
    throw new CliError("INVALID_PAYLOAD", "公开分身画像必须是 JSON 对象。");
  }
  const slug = String(raw.slug ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,47}$/.test(slug)) {
    throw new CliError("INVALID_SLUG", "slug 需为 3~48 位小写字母、数字、- 或 _。");
  }
  if (["pa-", "hl-", "official-"].some((p) => slug.startsWith(p))) {
    throw new CliError("RESERVED_SLUG", "pa-、hl-、official- 为平台保留前缀，请使用自定义 slug。");
  }
  const clean = { ...raw, slug };
  const serialized = JSON.stringify(clean);
  if (Buffer.byteLength(serialized, "utf8") > 8192) {
    throw new CliError("PAYLOAD_TOO_LARGE", "公开分身画像超出 8KB 上限。");
  }
  const unsafeReason = detectUnsafePublicTwinText(serialized);
  if (unsafeReason) {
    throw new CliError("UNSAFE_PUBLIC_TWIN_CONTENT", unsafeReason);
  }
  return clean;
}

async function commandSync(cfg) {
  if (!loadAccessToken()) {
    throw new CliError("AUTH_REQUIRED", "请先运行 login 绑定账号后再同步到手机阿喜。");
  }

  const cloud = cfg.privacy_mode === "cloud_sync";
  const memoryBatch = [];
  const planBatch = [];
  const skipped = [];
  let deferredMemories = 0;
  let deferredPlans = 0;

  if (cloud) {
    const snapshot = checkSyncSource();
    for (const m of listItems("memory", snapshot)) {
      if (m.synced || m.status === "archived") continue;
      if (m.confirmed !== true && !m.direct_entry) {
        skipped.push({ kind: "memory", client_item_id: m.client_item_id, reason: "未确认的记忆仅留在本地。" });
        continue;
      }
      const conv = toSyncMemory(m);
      if (!conv.ok) {
        skipped.push({ kind: "memory", client_item_id: m.client_item_id, title: m.title || null, reason: conv.reason });
      } else if (memoryBatch.length < SYNC_MEMORY_BATCH) {
        memoryBatch.push({ id: m.client_item_id, revision: m.revision, payload: conv.payload });
      } else {
        deferredMemories += 1;
      }
    }
    for (const p of listItems("plan", snapshot)) {
      if (p.synced || p.status === "archived") continue;
      const conv = toSyncPlan(p);
      if (!conv.ok) {
        skipped.push({ kind: "plan", client_item_id: p.client_item_id, symbol: p.symbol || null, reason: conv.reason });
      } else if (planBatch.length < SYNC_PLAN_BATCH) {
        planBatch.push({ id: p.client_item_id, revision: p.revision, payload: conv.payload });
      } else {
        deferredPlans += 1;
      }
    }
  }

  const { status, payload } = await apiRequest(cfg, "/api/agent-mode/sync", {
    method: "POST",
    body: {
      ...(cfg.last_synced_at ? { since: cfg.last_synced_at } : {}),
      privacy_mode: cfg.privacy_mode,
      memories_to_push: memoryBatch.map((x) => x.payload),
      plans_to_push: planBatch.map((x) => x.payload),
    },
  });
  if (!payload?.ok) throw apiFail(status, payload, "同步失败。");

  if (cloud) {
    if (
      !Array.isArray(payload.data?.pushed_memories) || payload.data.pushed_memories.length !== memoryBatch.length ||
      !Array.isArray(payload.data?.pushed_plans) || payload.data.pushed_plans.length !== planBatch.length ||
      !Number.isFinite(Date.parse(payload.data.synced_at))
    ) {
      throw new CliError("SYNC_UNCONFIRMED", "同步回执不完整，远端结果未确认。请核对后再操作，不要直接重复上传。");
    }
    const syncedAt = payload.data.synced_at;
    // Only the items that were actually sent in this request are marked as synced.
    markSynced([...memoryBatch, ...planBatch], syncedAt);
    writeJsonAtomic(
      path.join(workspaceDir(), "private", "remote-snapshot.json"),
      {
        synced_at: syncedAt,
        remote_memories: payload.data.remote_memories,
        remote_plans: payload.data.remote_plans,
        discipline_badges: payload.data.discipline_badges,
      },
      0o600,
    );
    cfg.last_synced_at = syncedAt;
    saveConfig(cfg);
  }

  const modifiedAfterSync = [...listItems("memory"), ...listItems("plan")]
    .filter((x) => x.modified_after_sync)
    .map((x) => x.client_item_id);

  out({
    ok: true,
    ...payload.data,
    local_report: {
      pushed_memory_ids: memoryBatch.map((x) => x.id),
      pushed_plan_ids: planBatch.map((x) => x.id),
      notification: "not_requested",
      remote_changes: cloud ? "snapshot_only" : "not_requested",
      skipped_invalid: skipped,
      remaining_unsynced: { memories: deferredMemories, plans: deferredPlans },
      modified_after_sync_not_pushed: modifiedAfterSync,
      next_step:
        deferredMemories + deferredPlans > 0
          ? `还有 ${deferredMemories + deferredPlans} 条超出单次上限，未上传；再运行一次 sync 即可继续。`
          : skipped.length > 0
            ? "部分条目未上传，请查看原因并核对内容和授权范围。"
            : null,
    },
  });
}

async function main() {
  const [command = "status", ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  if (command === "status") {
    const cfg = readJsonSafe(configPath(), null);
    out({
      ...localStatus(flags),
      authenticated: Boolean(loadAccessToken()),
      api_origin: cfg?.api_origin || DEFAULT_API_ORIGIN,
      has_pending_connect: Boolean(readJsonSafe(pendingConnectPath(), null)),
    });
    return;
  }

  if (await localCommand(command, flags)) return;

  if (command === "twins") return commandTwins(flags);
  const cfg = getOrCreateConfig();

  if (command === "config") {
    if (flags.privacy) {
      if (flags.privacy !== "cloud_sync" && flags.privacy !== "local_only") {
        throw new CliError("INVALID_PRIVACY_MODE", "--privacy must be cloud_sync or local_only.");
      }
      cfg.privacy_mode = flags.privacy;
      cfg.privacy_mode_explicit = true;
    }
    saveConfig(cfg);
    out({ ok: true, config: cfg });
    return;
  }

  if (command === "login") {
    if (flags.complete) {
      const pending = readJsonSafe(pendingConnectPath(), null);
      if (!pending?.connect_code || !pending?.poll_secret) {
        throw new CliError("NO_PENDING_CONNECT", "未找到待完成的绑定会话，请先运行 login --start。");
      }
      const { status, payload } = await apiRequest(cfg, "/api/public/agent-mode/connect/exchange", {
        method: "POST",
        body: { connect_code: pending.connect_code, poll_secret: pending.poll_secret },
      });
      if (!payload?.ok) throw apiFail(status, payload, "无法完成绑定兑换。");
      if (payload.data.status === "pending") {
        out({
          ok: true,
          status: "pending",
          message: "网页端尚未点击确认授权，请在浏览器打开链接完成邮箱或 Google 登录并点击确认。",
          connect_url: pending.connect_url,
        });
        return;
      }
      const prev = readJsonSafe(credentialsPath(), null);
      const preserved =
        prev && prev.profile_id === payload.data.profile_id
          ? {
              ...(Array.isArray(prev.learning_keys) ? { learning_keys: prev.learning_keys } : {}),
              ...(typeof prev.learning_origin === "string" ? { learning_origin: prev.learning_origin } : {}),
            }
          : {};
      writeJsonAtomic(
        credentialsPath(),
        {
          ...preserved,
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
      out({
        ok: true,
        status: "connected",
        profile_id: payload.data.profile_id,
        scopes: payload.data.scopes,
        privacy_mode: cfg.privacy_mode,
        note: "登录已完成；隐私模式保持不变（默认 local_only），只有在用户明确同意开启云同步并运行 config --privacy cloud_sync 后才会上传本地记录。",
      });
      return;
    }

    const rawClient = typeof flags.client === "string" ? flags.client : cfg.source_client || "unknown";
    const sourceClient = SOURCE_CLIENTS.has(rawClient) ? rawClient : "unknown";
    const { status, payload } = await apiRequest(cfg, "/api/public/agent-mode/connect/start", {
      method: "POST",
      body: { device_id: cfg.device_id, source_client: sourceClient },
    });
    if (!payload?.ok) throw apiFail(status, payload, "发起连接失败。");
    writeJsonAtomic(pendingConnectPath(), payload.data, 0o600);
    cfg.source_client = sourceClient;
    saveConfig(cfg);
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

  if (command === "sync") {
    await commandSync(cfg);
    return;
  }

  if (command === "publish-twin") {
    const raw = await readStdinOrFile(typeof flags.file === "string" ? flags.file : null);
    const sanitized = validateLocalPublishPayload(raw);
    const localPublicPath = path.join(workspaceDir(), "public", "twin-card.json");

    if (flags["dry-run"]) {
      writeJsonAtomic(localPublicPath, sanitized, 0o644);
      out({
        ok: true,
        mode: "dry_run",
        local_public_path: localPublicPath,
        payload_bytes: Buffer.byteLength(JSON.stringify(sanitized), "utf8"),
        sanitized,
        note: `本地格式与敏感信息自检通过。请将完整 JSON 展示给用户逐项确认后，运行 publish-twin --file ${localPublicPath} 正式发布。`,
      });
      return;
    }

    if (!loadAccessToken()) {
      throw new CliError("AUTH_REQUIRED", "在紫色轴线网络发布公开分身前，请先运行 login 绑定账号。");
    }
    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/twin/publish", {
      method: "POST",
      body: sanitized,
    });
    if (!payload?.ok) throw apiFail(status, payload, "发布分身失败。");
    writeJsonAtomic(localPublicPath, sanitized, 0o644);
    out({ ok: true, ...payload.data });
    return;
  }

  if (command === "unpublish-twin") {
    if (!loadAccessToken()) {
      throw new CliError("AUTH_REQUIRED", "请先运行 login 绑定账号。");
    }
    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/twin/unpublish", {
      method: "POST",
      body: {},
    });
    if (!payload?.ok) throw apiFail(status, payload, "下架分身失败。");
    out({ ok: true, ...payload.data });
    return;
  }

  throw new CliError(
    "UNKNOWN_COMMAND",
    `未知命令 "${command}"。支持：status, config, login, twins, list, save-local, sync, publish-twin, unpublish-twin`,
  );
}

runMain(main);

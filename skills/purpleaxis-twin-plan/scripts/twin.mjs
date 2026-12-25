#!/usr/bin/env node
// User-triggered account recovery and sync. No background jobs and no model calls.
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import {
  CliError,
  credentialsDir,
  credentialsPath,
  digest,
  out,
  readJsonSafe,
  runMain,
  v2Path,
} from "./workspace.mjs";
import { apiRequest, getOrCreateConfig, loadAccessToken } from "./agent-client.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";
import { check, hash, fingerprint } from "./learning-store.mjs";
import { uuid, keyFile, seal, open, valid } from "./learning-snapshot.mjs";
import { deviceDay, deviceSnapshot, install, merge, todayResearch } from "./learning-merge.mjs";

const pendingFile = path.join(credentialsDir(), "learning-login.json");
const linkFile = v2Path("learning-link.json");
function parse() {
  const [action, ...args] = process.argv.slice(2);
  check(
    ["restore", "sync", "delete"].includes(action),
    "INVALID_INPUT",
    "请选择取回、同步或删除云端学习档案。",
  );
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    check(!Object.hasOwn(opts, arg));
    if (arg === "--client" || arg === "--confirm") {
      check(args[i + 1]);
      opts[arg] = args[++i];
    } else {
      check((arg === "--today" && action === "sync") || arg === "--login");
      opts[arg] = true;
    }
  }
  const confirm = opts["--confirm"],
    client = opts["--client"] ?? "unknown";
  check(!confirm || fingerprint(confirm));
  check(
    ["codex", "claude-code", "cursor", "openclaw", "antigravity", "desktop-gui", "unknown"].includes(client),
  );
  check(!confirm || !opts["--login"]);
  return {
    action,
    confirm,
    client,
    login: opts["--login"],
    day: opts["--today"] ? deviceDay(Date.now()) : null,
  };
}
async function connect(cfg, client) {
  const pending = readJsonSafe(pendingFile, null);
  const exchange =
    pending && pending.origin === cfg.api_origin && Date.parse(pending.expires_at) > Date.now();
  const { payload } = await apiRequest(
    cfg,
    "/api/public/agent-mode/connect/" + (exchange ? "exchange" : "start"),
    {
      method: "POST",
      publicCatalog: true,
      body: exchange
        ? { connect_code: pending.connect_code, poll_secret: pending.poll_secret, learning_unlock: true }
        : { device_id: "learn-v1-" + digest(cfg.device_id).slice(0, 32), source_client: client },
    },
  );
  if (!payload?.ok) {
    if (
      exchange &&
      ["CONNECT_SESSION_EXPIRED", "CONNECT_SESSION_CONSUMED", "CONNECT_SESSION_NOT_FOUND"].includes(
        payload?.error?.code,
      )
    )
      fs.unlinkSync(pendingFile);
    throw new CliError("CONNECT_FAILED", "登录未完成，请重新发起连接或检查服务版本。");
  }
  const data = payload.data;
  if (!exchange || data.status === "pending") {
    const session = exchange ? pending : data;
    const u = new URL(session.connect_url);
    check(
      u.origin === "https://app.purpleaxis.xyz" &&
        u.pathname === "/connect" &&
        u.searchParams.get("connect") === session.connect_code &&
        !u.username &&
        !u.password,
      "INVALID_CONNECT_URL",
      "请检查登录地址。",
    );
    if (!exchange) writeJsonAtomic(pendingFile, { origin: cfg.api_origin, ...data });
    out({
      ok: true,
      status: "awaiting_browser_confirm",
      connect_url: "https://app.purpleaxis.xyz/connect?connect=" + encodeURIComponent(session.connect_code),
      expires_at: session.expires_at,
    });
    return null;
  }
  check(
    data.status === "authorized" &&
      uuid(data.profile_id) &&
      typeof data.access_token === "string" &&
      data.access_token.startsWith("pa_at_") &&
      Array.isArray(data.scopes) &&
      data.scopes.includes("memory:sync"),
    "LOGIN_REQUIRED",
    "未获得学习档案访问权限。",
  );
  if (!data.scopes.includes("learning:unlock")) {
    fs.unlinkSync(pendingFile);
    throw new CliError("LEARNING_NOT_GRANTED", "未获得本机取回私人学习档案的权限，未读取云端内容。");
  }
  const managed = data.learning_keys ?? [];
  check(Array.isArray(managed) && managed.length <= 4 && managed.every(fingerprint));
  writeJsonAtomic(
    credentialsPath(),
    {
      access_token: data.access_token,
      profile_id: data.profile_id,
      scopes: data.scopes,
      connected_at: new Date().toISOString(),
      learning_keys: managed,
      learning_origin: cfg.api_origin,
    },
    0o600,
  );
  fs.unlinkSync(pendingFile);
  return data.access_token;
}
function unlock(cfg, token, account, snapshot) {
  const own = readJsonSafe(keyFile, null);
  const saved = readJsonSafe(credentialsPath(), null);
  const bound =
    saved?.access_token === token &&
    saved.learning_origin === cfg.api_origin &&
    digest("pa.learning.v1:" + saved.profile_id) === account;
  const keys = [];
  if (own?.account === account) {
    check(fingerprint(own.key), "RECOVERY_KEY_REQUIRED", "原恢复密钥格式异常，已保留原件。");
    keys.push({ mode: "device", key: own.key });
  }
  if (bound && Array.isArray(saved.learning_keys)) {
    for (const key of saved.learning_keys) if (fingerprint(key)) keys.push({ mode: "managed", key });
  }
  const aad = Buffer.from("pa.learning.v1:" + account);
  for (const entry of keys) {
    const key = Buffer.from(entry.key, "hex");
    try {
      const cloud = snapshot ? open(snapshot.sealed, key, aad) : null;
      return {
        mode: entry.mode,
        key,
        aad,
        cloud,
        proof: createHmac("sha256", key)
          .update("write:" + account)
          .digest("hex"),
      };
    } catch (e) {
      if (e.code !== "DECRYPT_FAILED") throw e;
    }
  }
  if (!bound) return null; // older token: a fresh, browser-authorized login is required
  if (!keys.length && !snapshot)
    throw new CliError("MANAGED_UNAVAILABLE", "账号托管尚未配置，请使用原有的本机加密备份方式。");
  throw new CliError(
    "RECOVERY_KEY_REQUIRED",
    "未能解锁。端侧加密档案需原恢复密钥，托管档案请核对账号和服务密钥版本。未覆盖原件。",
  );
}

runMain(async () => {
  const { action, confirm, client, login, day } = parse();
  const cfg = getOrCreateConfig();
  let token = loadAccessToken();
  const reconnect = async () => {
    check(!confirm, "PREVIEW_CHANGED", "登录已变化，请重新预览。");
    check(
      !process.env.PURPLEAXIS_AGENT_TOKEN?.trim(),
      "LOGIN_REQUIRED",
      "环境凭证不能自动替换，请在已授权的账号环境重试。",
    );
    return connect(cfg, client);
  };
  if (login || !token || fs.existsSync(pendingFile)) {
    token = await reconnect();
    if (!token) return;
  }
  async function call(command, body) {
    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/learning-backup/" + command, {
      expectedToken: token,
      ...(body ? { method: "POST", body } : {}),
    });
    if (!payload?.ok || status !== 200) {
      if (status === 401) throw new CliError("LOGIN_REQUIRED", "请重新登录。");
      if (status === 409) throw new CliError("BACKUP_CONFLICT", "云端已更新，请重新比较。");
      throw new CliError("BACKUP_UNAVAILABLE", "暂时无法核验云端学习档案，请稍后查状态。");
    }
    const result = payload.data;
    valid(fingerprint(result?.account) && (result.snapshot === null || uuid(result.snapshot?.revision)));
    return result;
  }
  let bundle;
  for (let i = 0; i < 2; i++) {
    try {
      const { account, snapshot } = await call("download");
      if (!snapshot && action !== "sync") return out({ ok: true, status: "no_snapshot", changed: false });
      const unlocked = unlock(cfg, token, account, snapshot);
      if (unlocked) {
        bundle = {
          ...unlocked,
          account,
          revision: snapshot?.revision ?? null,
          updated_at: snapshot?.updated_at ?? null,
        };
        break;
      }
    } catch (e) {
      if (e.code !== "LOGIN_REQUIRED" || i !== 0) throw e;
    }
    if (i === 1) throw new CliError("LOGIN_REQUIRED", "请检查当前账号授权。");
    token = await reconnect();
    if (!token) return;
  }
  const { account, mode, key, aad, cloud, proof, revision, updated_at } = bundle;
  const before = deviceSnapshot(),
    last = readJsonSafe(linkFile, null);
  check(
    !last || last.account === account,
    "ACCOUNT_CHANGED",
    "本机档案属于另一账号，请切回原账号或使用空工作区。",
  );
  const info = { action, account_hint: account.slice(0, 12), protection: mode, revision, updated_at, day };
  const link = (rev) => writeJsonAtomic(linkFile, { account, revision: rev });
  if (action === "restore") {
    const { changed, merged } = merge(before, cloud);
    if (changed.length) install(before, merged);
    link(revision);
    return out({
      ok: true,
      ...info,
      status: changed.length ? "restored" : "up_to_date",
      received: changed,
      uploaded: false,
    });
  }
  const removed = !revision && Boolean(last?.revision);
  let changed = [],
    candidate = null,
    received = [],
    combined = null;
  if (action === "sync") {
    check(before, "NO_LOCAL_DATA", "本机还没有可同步的研究。");
    const selected = day ? todayResearch(before, day) : before;
    ({ merged: candidate, changed } = merge(cloud, selected, day));
    if (!day && cloud) ({ merged: combined, changed: received } = merge(before, cloud));
    if (!changed.length && !received.length)
      return out({ ok: true, ...info, status: "nothing_to_sync", uploaded: false });
  }
  const approval = hash([
    action,
    day,
    account,
    mode,
    token,
    cfg.api_origin,
    v2Path("."),
    revision,
    proof,
    cloud,
    before,
    last,
  ]);
  const preview = {
    ...info,
    send: changed,
    receive: received,
    cloud_copy_missing: removed,
    platform_can_decrypt: mode === "managed",
  };
  if (!confirm) return out({ ok: true, ...preview, status: "review", fingerprint: approval, applied: false });
  check(confirm === approval, "PREVIEW_CHANGED", "日期、账号、工作区或版本有变化，请重新确认。");
  const params = { expected_revision: revision, confirm_private: true, write_proof: proof };
  if (action === "delete") {
    const deleted = await call("delete", params);
    valid(deleted.account === account && deleted.deleted && deleted.snapshot === null);
    return out({ ok: true, ...info, status: "deleted", revision: null, local_preserved: true });
  }
  let current = revision,
    currentTime = updated_at;
  if (changed.length) {
    const receipt = await call("upload", { ...params, sealed: seal(candidate, key, aad) });
    valid(receipt.account === account && receipt.snapshot && receipt.snapshot.revision !== revision);
    current = receipt.snapshot.revision;
    currentTime = receipt.snapshot.updated_at;
  }
  try {
    if (received.length) install(before, combined);
    link(current);
  } catch (e) {
    if (changed.length)
      throw new CliError("CLOUD_SAVED_LOCAL_PENDING", "云端已保存，本机合并尚未完成，请重新取回。", {
        revision: current,
      });
    throw e;
  }
  out({
    ok: true,
    ...preview,
    status: "synced",
    revision: current,
    updated_at: currentTime,
    uploaded: !!changed.length,
    applied: true,
  });
});

#!/usr/bin/env node
// Explicit encrypted snapshots only. Separate from legacy plan/memory sync and public publishing.
import fs from "node:fs";
import { randomBytes, createHmac } from "node:crypto";
import { CliError, out, runMain, readConfig, credentialsDir, readJsonSafe, v2Path } from "./workspace.mjs";
import { apiRequest, loadAccessToken, DEFAULT_API_ORIGIN } from "./agent-client.mjs";
import { check, hash, fingerprint } from "./learning-store.mjs";
import {
  keyFile,
  uuid,
  local,
  summary,
  empty,
  restore,
  extendsSnapshot,
  seal,
  open,
  valid,
} from "./learning-snapshot.mjs";

runMain(async () => {
  const [action, ...args] = process.argv.slice(2);
  check(
    ["status", "init", "upload", "restore", "delete"].includes(action) &&
      (!args.length ||
        (action !== "status" && args.length === 2 && args[0] === "--confirm" && fingerprint(args[1]))),
    "INVALID_INPUT",
    "仅支持 status、init、upload、restore、delete 及对应预览确认码。",
  );
  const config = readConfig(),
    token = loadAccessToken();
  check(token, "LOGIN_REQUIRED", "请先绑定账号。");
  const cfg = {
    api_origin: process.env.PURPLEAXIS_API_ORIGIN || config.api_origin || DEFAULT_API_ORIGIN,
    device_id: config.device_id || "learning-backup",
  };
  async function call(command, body) {
    const { status, payload } = await apiRequest(cfg, "/api/agent-mode/learning-backup/" + command, {
      expectedToken: token,
      ...(body ? { method: "POST", body } : {}),
    });
    if (!payload?.ok || status !== 200) {
      const code = payload?.error?.code;
      if ([404, 405].includes(status))
        throw new CliError("BACKUP_UNAVAILABLE", "当前服务尚未支持私有快照，未改用普通同步。");
      if (status === 409) throw new CliError("BACKUP_CONFLICT", "远端已改变或密钥不匹配，请重新核对。");
      throw new CliError(
        ["INVALID_AGENT_TOKEN", "INSUFFICIENT_AGENT_SCOPE", "BACKUP_UNAVAILABLE"].includes(code)
          ? code
          : "BACKUP_FAILED",
        "私有备份请求未确认，请先检查账号权限和远端状态。",
      );
    }
    valid(
      fingerprint(payload.data?.account) &&
        (payload.data.snapshot === null || uuid(payload.data.snapshot?.revision)),
    );
    return payload.data;
  }
  const { account, snapshot } = await call(["upload", "restore"].includes(action) ? "download" : "status");
  const revision = snapshot?.revision ?? null;
  const info = {
    action,
    account_hint: account.slice(0, 12),
    revision,
    updated_at: snapshot?.updated_at ?? null,
    public: false,
  };
  if (action === "status")
    return out({ ...info, online_verified: true, key_present: fs.existsSync(keyFile) });
  if (action === "init") {
    check(
      !revision && !fs.existsSync(keyFile),
      "KEY_EXISTS",
      "已有密钥或快照，不会重新生成。请保管或迁入原密钥。",
    );
    const fingerprint = hash([action, account, cfg.api_origin, token, keyFile]);
    if (!args.length) return out({ ...info, key_file: keyFile, created: false, fingerprint });
    check(args[1] === fingerprint, "PREVIEW_CHANGED", "账号或路径已改变。");
    fs.mkdirSync(credentialsDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, JSON.stringify({ account, key: randomBytes(32).toString("hex") }), {
      mode: 0o600,
      flag: "wx",
    });
    return out({ ...info, key_file: keyFile, created: true });
  }
  const recovery = readJsonSafe(keyFile, null);
  check(
    recovery?.account === account && fingerprint(recovery.key),
    "RECOVERY_KEY_REQUIRED",
    "需要本账号的恢复密钥文件，请勿发送密钥内容。",
  );
  const key = Buffer.from(recovery.key, "hex"),
    aad = Buffer.from("pa.learning.v1:" + account);
  const write_proof = createHmac("sha256", key)
    .update("write:" + account)
    .digest("hex");
  const remote = revision && action !== "delete" ? open(snapshot.sealed, key, aad) : null;
  if (action !== "upload") check(revision, "NO_SNAPSHOT", "当前账号还没有快照。");
  if (action === "restore") empty();
  const data = action === "upload" ? local() : remote;
  if (action === "upload" && remote) {
    check(extendsSnapshot(remote, data), "DIVERGED", "本地缺失云端历史或两端已分叉，已停止覆盖。");
    if (hash(remote) === hash(data)) return out({ ...info, unchanged: true, uploaded: false });
  }
  const sealed = action === "upload" ? seal(data, key, aad) : null;
  const approval = hash([action, cfg.api_origin, account, token, write_proof, revision, v2Path("."), data]);
  const preview = { ...info, ...(data ? summary(data) : {}) };
  if (!args.length) return out({ ...preview, fingerprint: approval, applied: false });
  check(args[1] === approval, "PREVIEW_CHANGED", "账号、快照或本地内容有变化，请重新预览。");
  if (action === "restore") {
    restore(data);
    return out({ ...preview, restored: true });
  }
  const result = await call(action, {
    expected_revision: revision,
    confirm_private: true,
    write_proof,
    ...(sealed ? { sealed } : {}),
  });
  valid(
    result.account === account &&
      (sealed
        ? result.snapshot && result.snapshot.revision !== revision
        : result.deleted === true && result.snapshot === null),
  );
  out({
    ...preview,
    revision: result.snapshot?.revision ?? null,
    updated_at: result.snapshot?.updated_at ?? null,
    uploaded: !!sealed,
    deleted: !sealed,
  });
});

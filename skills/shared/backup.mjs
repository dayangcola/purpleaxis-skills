#!/usr/bin/env node
// Explicit encrypted snapshots only. Separate from legacy plan/memory sync and public publishing.
import fs from "node:fs";
import path from "node:path";
import { randomBytes, createCipheriv, createDecipheriv, createHmac } from "node:crypto";
import {
  CliError,
  out,
  runMain,
  readConfig,
  credentialsDir,
  readJsonSafe,
  readWorkspace,
  v2Path,
} from "./workspace.mjs";
import { apiRequest, loadAccessToken, DEFAULT_API_ORIGIN } from "./agent-client.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";
import { check, hash, fingerprint, inspectLearning, filename } from "./learning-store.mjs";
import { journalKinds, validEntry, validLinks, shape } from "./journal-schema.mjs";

const keyFile = path.join(credentialsDir(), "learning-recovery-v1.json");
const uuid = (s) => typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const valid = (v) => check(v, "INVALID_SNAPSHOT", "快照损坏或版本不兼容，未覆盖本地档案。");
function validate(snapshot) {
  valid(
    shape(snapshot, {
      workspace_id: uuid,
      records: Array.isArray,
      learning: (s) => shape(s, { workspace_id: uuid, version: (v) => v === 1, history: Array.isArray }),
    }),
  );
  const ids = new Set();
  for (const row of snapshot.records) {
    valid(
      shape(row, {
        id: (id) => typeof id === "string" && !!id && !ids.has(id),
        kind: (k) => journalKinds.includes(k),
        versions: (a) => Array.isArray(a) && a.length > 0,
      }),
    );
    ids.add(row.id);
    valid(row.versions.every((v, i) => validEntry(row.kind, v, row.versions[i - 1])));
  }
  valid(validLinks(snapshot.records));
  inspectLearning(snapshot, snapshot.learning);
  return snapshot;
}
function local() {
  const { state, mode } = readWorkspace();
  check(mode === "ready", "NO_LOCAL_DATA", "当前工作区没有可备份的新版学习档案。");
  const workspace_id = state.workspace_id;
  const learning = readJsonSafe(filename, { workspace_id, version: 1, history: [] });
  // Exclude plan-linked evidence, reviews and rules, including indirect links.
  const plans = new Set(state.records.filter((r) => r.kind === "plan").map((r) => r.id));
  const linked = new Set(
    state.records.filter((r) => plans.has(r.versions[0].target?.record_id)).map((r) => r.id),
  );
  const records = state.records.filter(
    (r) => journalKinds.includes(r.kind) && !linked.has(r.id) && !linked.has(r.versions[0].origin?.record_id),
  );
  check(records.length || learning.history.length, "NO_LOCAL_DATA", "没有可备份的研究、练习或归纳。");
  return validate({ workspace_id, records, learning });
}
function summary(data) {
  return {
    records: Object.fromEntries(
      journalKinds.map((k) => [k, data.records.filter((r) => r.kind === k).length]),
    ),
    learning_versions: data.learning.history.length,
  };
}
function empty() {
  check(
    readWorkspace().mode === "empty" &&
      !fs.existsSync(filename) &&
      (!fs.existsSync(v2Path(".")) || fs.readdirSync(v2Path(".")).length === 0),
    "WORKSPACE_NOT_EMPTY",
    "只能恢复到空工作区，请保留当前档案或选择新的 PURPLEAXIS_HOME。",
  );
}
function restore(data) {
  const dest = v2Path("."),
    parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(parent, ".learning-"));
  try {
    writeJsonAtomic(path.join(staging, "state.json"), {
      schema_version: 2,
      workspace_id: data.workspace_id,
      generation: 1,
      legacy_manifest: {},
      receipts: [],
      isolated: [],
      records: data.records,
    });
    writeJsonAtomic(path.join(staging, "agent-learning.json"), data.learning);
    empty();
    // A concurrent writer creates a nonempty directory, so rename cannot clobber it.
    fs.renameSync(staging, dest);
  } finally {
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  }
}
function extendsSnapshot(old, next) {
  const prefix = (a, b) => a.length <= b.length && a.every((v, i) => hash(v) === hash(b[i]));
  const byId = new Map(next.records.map((r) => [r.id, r]));
  return (
    old.workspace_id === next.workspace_id &&
    prefix(old.learning.history, next.learning.history) &&
    old.records.every((r) => {
      const candidate = byId.get(r.id);
      return candidate?.kind === r.kind && prefix(r.versions, candidate.versions);
    })
  );
}
function seal(data, key, aad) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const bytes = Buffer.from(JSON.stringify(data));
  check(bytes.length <= 1048576, "BACKUP_TOO_LARGE", "加密前快照超过 1 MiB，未上传。");
  return Buffer.concat([nonce, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]).toString(
    "base64url",
  );
}
function open(sealed, key, aad) {
  try {
    const bytes = Buffer.from(sealed, "base64url");
    valid(bytes.toString("base64url") === sealed && bytes.length <= 1048576 + 28);
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAAD(aad);
    cipher.setAuthTag(bytes.subarray(-16));
    return validate(
      JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString("utf8")),
    );
  } catch {
    throw new CliError("DECRYPT_FAILED", "无法核验快照，请检查恢复密钥、账号和版本。");
  }
}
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

// Explicit encrypted snapshots only. Separate from legacy plan/memory sync and public publishing.
import fs from "node:fs";
import path from "node:path";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { CliError, credentialsDir, readJsonSafe, readWorkspace, v2Path } from "./workspace.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";
import { check, hash, inspectLearning, filename } from "./learning-store.mjs";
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
function local(allowEmpty = false) {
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
  check(
    allowEmpty || records.length || learning.history.length,
    "NO_LOCAL_DATA",
    "没有可备份的研究、练习或归纳。",
  );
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

export { keyFile, uuid, validate, local, summary, empty, restore, extendsSnapshot, seal, open, valid };

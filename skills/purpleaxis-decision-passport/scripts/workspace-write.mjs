import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {
  CliError,
  PLAN_ACTIONS,
  MEMORY_TYPES,
  toStringList,
  out,
  readStdinOrFile,
  listItems,
  readWorkspace,
  v2Path,
  digest,
  current,
  draftKind,
  validDate,
  isObject,
} from "./workspace.mjs";

import { writeJsonAtomic } from "./atomic-file.mjs";

function normalizePlan(input) {
  return {
    symbol: String(input.symbol ?? "")
      .trim()
      .toUpperCase(),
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

// All writers share this short, synchronous transaction. Never hold a lock over network I/O.
function transaction(change) {
  const lock = v2Path("write.lock");
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST")
      throw new CliError("WORKSPACE_BUSY", "工作区正在写入或上次写入中断，请稍后核对。");
    throw new CliError("WORKSPACE_UNWRITABLE", "无法写入工作区，未保存。");
  }
  try {
    fs.writeFileSync(
      path.join(lock, "owner.json"),
      JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }),
      { mode: 0o600, flag: "wx" },
    );
    const { state, mode } = readWorkspace();
    const before = JSON.stringify(state);
    const response = change(state, mode);
    if (response.replayed) return response;
    const latest = readWorkspace();
    if (JSON.stringify(latest.state) !== before)
      throw new CliError("REVISION_CONFLICT", "数据已变化，请重新读取。");
    if (mode === "ready") writeJsonAtomic(v2Path("state.prev.json"), latest.state);
    state.workspace_id ??= crypto.randomUUID();
    state.generation++;
    writeJsonAtomic(v2Path("state.json"), state);
    return response;
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError("WORKSPACE_UNWRITABLE", "本地提交失败，请核对工作区状态。");
  } finally {
    fs.rmSync(path.join(lock, "owner.json"), { force: true });
    fs.rmdirSync(lock);
  }
}

function preview(state, mode) {
  return {
    ok: true,
    workspace_state: mode,
    source_digest: digest(JSON.stringify(state.legacy_manifest)),
    counts: Object.fromEntries(
      ["plan", "memory", "profile", "passport"].map((k) => [k, state.records.filter((r) => r.kind === k).length]),
    ),
    isolated: state.isolated,
  };
}

function upgrade(confirm) {
  if (confirm === undefined) {
    const { state, mode } = readWorkspace();
    return preview(state, mode);
  }
  return transaction((state, mode) => {
    const report = preview(state, mode);
    if (mode !== "legacy" || confirm !== report.source_digest) {
      throw new CliError("PREVIEW_CHANGED", "仅可确认当前旧档案预览，请重新检查。");
    }
    return {
      ...report,
      workspace_state: "ready",
      local: "committed",
      remote: "not_requested",
      notification: "not_requested",
    };
  });
}

function requireReady(mode) {
  if (mode === "legacy")
    throw new CliError("UPGRADE_REQUIRED", "发现旧档案。先运行 upgrade 预览，用户同意后再导入。");
}

export function checkSyncSource() {
  const { mode, state } = readWorkspace();
  requireReady(mode);
  return state;
}

// A remote acknowledgement covers only the revision sent, even if the user edited it in flight.
export function markSynced(batch, syncedAt) {
  if (!batch.length) return;
  transaction((state, mode) => {
    requireReady(mode);
    for (const { id, revision } of batch) {
      const record = state.records.find((r) => r.id === id);
      if (!record || !record.versions[revision - 1])
        throw new CliError("REVISION_CONFLICT", "上传后本地记录已变动，请核对。");
      const data = current(record);
      data.synced = true;
      data.synced_at = syncedAt;
      data.modified_after_sync = record.versions.length !== revision;
    }
    return { ok: true };
  });
}

function normalizeItem(kind, input) {
  if (input.status != null && !["archived", "active"].includes(input.status)) {
    throw new CliError("INVALID_STATUS", "状态需为 active 或 archived。");
  }
  if (kind === "plan") {
    if (
      typeof input.symbol !== "string" ||
      typeof input.thesis !== "string" ||
      ["market", "strategy", "review_due_date"].some((k) => input[k] != null && typeof input[k] !== "string") ||
      ["trigger_conditions", "invalidation_conditions"].some(
        (k) => input[k] != null && (!Array.isArray(input[k]) || input[k].some((v) => typeof v !== "string")),
      )
    ) {
      throw new CliError("INVALID_PLAN", "请检查标的、策略、日期和条件列表。");
    }
    const plan = normalizePlan(input);
    if (
      !plan.symbol ||
      Array.from(plan.thesis).length < 4 ||
      (plan.review_due_date && !validDate(plan.review_due_date))
    ) {
      throw new CliError("INVALID_PLAN", "请核对标的、至少四字的计划依据和有效的 YYYY-MM-DD 复盘日。");
    }
    if (input.planned_action != null && !PLAN_ACTIONS.has(input.planned_action)) {
      throw new CliError("INVALID_PLAN", "无法识别计划动作。");
    }
    return { ...plan, strategy: input.strategy ? String(input.strategy) : null };
  }
  if (
    typeof input.title !== "string" ||
    typeof input.content !== "string" ||
    (input.confirmed != null && typeof input.confirmed !== "boolean")
  )
    throw new CliError("INVALID_MEMORY", "记忆字段类型不正确。");
  const memory = normalizeMemory(input);
  if (
    Array.from(memory.title).length < 2 ||
    Array.from(memory.content).length < 4 ||
    (input.memory_type != null && !MEMORY_TYPES.has(input.memory_type))
  ) {
    throw new CliError("INVALID_MEMORY", "请核对记忆类型、标题和内容。");
  }
  // Pre-v2 clients save a user-entered memory without a confirmation field.
  // This does not promote it to a rule. Explicitly pending and imported observations stay local.
  return { ...memory, confirmed: input.confirmed === true, direct_entry: input.confirmed === undefined };
}

function save(kind, input) {
  if (!isObject(input)) throw new CliError("INVALID_PAYLOAD", "请输入 JSON 对象。");
  const { operation_id, expected_revision, client_item_id, ...patch } = input;
  if (
    operation_id !== undefined &&
    (typeof operation_id !== "string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(operation_id))
  ) {
    throw new CliError("INVALID_OPERATION_ID", "操作编号不合法。");
  }
  const draft = kind === "draft";
  if (draft) kind = draftKind(patch);
  if (!kind || (!draft && !["plan", "memory"].includes(kind))) {
    throw new CliError("INVALID_KIND", "需要 plan、memory 或包含已知 schema_version 的 draft。");
  }
  if (!draft && client_item_id !== undefined && (typeof client_item_id !== "string" || !client_item_id.trim())) {
    throw new CliError("ITEM_NOT_FOUND", "记录编号不能为空。");
  }
  if (
    kind === "profile" &&
    (["primary_markets", "focus_symbols_or_themes"].some(
      (k) => patch[k] != null && (!Array.isArray(patch[k]) || patch[k].some((v) => typeof v !== "string")),
    ) ||
      ["goal", "risk_tolerance", "investment_horizon"].some(
        (k) => patch[k] != null && typeof patch[k] !== "string",
      ))
  ) {
    throw new CliError("INVALID_PAYLOAD", "画像字段格式不正确。");
  }
  const op = operation_id ?? crypto.randomUUID();
  let savedItem;
  const response = commitOperation(op, { kind, input }, (state) => {
    const id = draft ? kind : (client_item_id ?? (kind === "plan" ? "plan_" : "mem_") + crypto.randomUUID());
    let record = state.records.find((r) => r.id === id);
    if ((!draft && client_item_id != null && !record) || (record && record.kind !== kind)) {
      throw new CliError("ITEM_NOT_FOUND", "没有这个类型和编号的记录。");
    }
    const revision = record?.versions.length ?? 0;
    if ((record || expected_revision !== undefined) && expected_revision !== revision) {
      throw new CliError("REVISION_CONFLICT", "更新前请核对当前版本并传 expected_revision。", {
        current_revision: revision,
      });
    }
    const existing = record ? current(record) : null;
    const merged = { ...existing, ...patch };
    if (kind === "memory" && existing && syncedFieldsChanged(kind, existing, merged) && patch.confirmed !== true) {
      merged.confirmed = false;
    }
    const now = new Date().toISOString();
    if (
      kind === "plan" &&
      existing &&
      ((patch.symbol !== undefined &&
        String(patch.symbol).trim().toUpperCase() !== existing.symbol.toUpperCase()) ||
        ["market", "strategy"].some((k) => existing[k] && patch[k] !== undefined && existing[k] !== patch[k]))
    ) {
      throw new CliError("PLAN_IDENTITY_CONFLICT", "标的、市场或策略与原计划不同，请核对目标。");
    }
    const data = draft ? (kind === "profile" ? merged : patch) : normalizeItem(kind, merged);
    const warnings = [];
    if (!draft) {
      data.created_at = existing?.created_at ?? now;
      data.synced = existing?.synced === true;
      if (data.synced) {
        data.synced_at = existing.synced_at;
        data.modified_after_sync =
          !!existing.modified_after_sync ||
          syncedFieldsChanged(kind, existing, data) ||
          existing.status !== data.status;
        if (data.modified_after_sync) warnings.push("本次修改只在本机生效，云端旧版未更新。");
      }
      if (kind === "plan" && !data.invalidation_conditions.length) warnings.push("尚未记录判断失效条件。");
      if (kind === "plan" && data.review_due_date) warnings.push("仅记录复盘日，未创建手机提醒。");
    }
    data.updated_at = now;
    if (!record) {
      record = { id, kind, versions: [] };
      state.records.push(record);
    }
    record.versions.push(data);
    savedItem = data;
    const result = {
      ok: true,
      kind: draft ? "draft" : kind,
      record_kind: kind,
      operation_id: op,
      client_item_id: id,
      revision: revision + 1,
      generation: state.generation + 1,
      action: revision ? "updated" : "created",
      warnings,
      local: "committed",
      remote: "not_requested",
      notification: "not_requested",
    };
    return result;
  });
  if (draft || response.replayed) return response;
  return {
    ...response,
    item: { ...savedItem, client_item_id: response.client_item_id, revision: response.revision },
  };
}

export function commitOperation(op, payload, change) {
  const hash = digest(
    JSON.stringify(payload, (_, value) =>
      isObject(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]]),
          )
        : value,
    ),
  );
  return transaction((state, mode) => {
    requireReady(mode);
    const prior = state.receipts.find((r) => r.operation_id === op);
    if (prior) {
      if (prior.digest !== hash) throw new CliError("OPERATION_CONFLICT", "该操作编号已用于不同内容。");
      return { ...prior.result, replayed: true };
    }
    const result = change(state);
    state.receipts.push({ operation_id: op, digest: hash, result });
    return result;
  });
}

export async function localCommand(command, flags) {
  if (command === "history") {
    const { state } = readWorkspace();
    const record = state.records.find((r) => r.id === flags.id);
    if (!record) throw new CliError("ITEM_NOT_FOUND", "请提供要查看的记录编号。");
    out({
      ok: true,
      kind: record.kind,
      client_item_id: record.id,
      versions: record.versions.map((item, i) => ({ revision: i + 1, item })),
    });
  } else if (command === "upgrade") out(upgrade(flags.confirm));
  else if (command === "list") {
    const items = listItems(flags.kind);
    out({ ok: true, kind: flags.kind, total: items.length, items });
  } else if (command === "save-local") {
    out(save(flags.kind, await readStdinOrFile(typeof flags.file === "string" ? flags.file : null)));
  } else return false;
  return true;
}

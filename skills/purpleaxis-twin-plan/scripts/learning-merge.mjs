// Merge immutable histories only. Never resolve concurrent revisions by timestamp.
import fs from "node:fs";
import { CliError, readWorkspace, v2Path } from "./workspace.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";
import { check, hash, filename } from "./learning-store.mjs";
import { local, restore, validate } from "./learning-snapshot.mjs";

export function deviceDay(timestamp) {
  const d = new Date(timestamp);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

// Include only records changed that day and the minimum required version chain of their dependencies.
export function todayResearch(data, day) {
  const index = new Map(data.records.map((r) => [r.id, r])),
    needed = new Map();
  function include(id, revision) {
    if ((needed.get(id) ?? 0) >= revision) return;
    const r = index.get(id);
    check(r && revision <= r.versions.length, "INVALID_LINK", "研究的关联材料不完整。");
    // Never send an outdated approval if the user has already withdrawn it.
    needed.set(id, r.kind === "rule" ? r.versions.length : revision);
    for (const v of r.versions.slice(0, needed.get(id))) {
      const refs = [v.target, v.origin, v.corrects, ...(v.evidence ?? [])].filter(Boolean);
      for (const ref of refs) include(ref.record_id, ref.revision);
    }
  }
  for (const r of data.records) {
    if (!["research", "review", "rule", "evidence"].includes(r.kind)) continue;
    const last = r.versions.findLastIndex((v) => deviceDay(v.updated_at) === day);
    if (last >= 0) include(r.id, last + 1);
  }
  return validate({
    workspace_id: data.workspace_id,
    records: data.records
      .filter((r) => needed.has(r.id))
      .map((r) => ({ ...r, versions: r.versions.slice(0, needed.get(r.id)) })),
    learning: { version: 1, workspace_id: data.workspace_id, history: [] },
  });
}
function emptyData(workspace_id) {
  return { workspace_id, records: [], learning: { version: 1, workspace_id, history: [] } };
}
export function merge(destination, source, day) {
  check(
    !destination || destination.workspace_id === source.workspace_id,
    "OTHER_WORKSPACE",
    "两套档案独立建立，请用空工作区取回。不会按同名项目覆盖。",
  );
  const merged = structuredClone(destination ?? emptyData(source.workspace_id));
  const changed = [],
    conflicts = [];
  const sources = new Map(source.records.map((r) => [r.id, r]));
  function labelFor(v) {
    // Show only the short subject of the referenced version, never the research body.
    for (let i = 0; i < 3 && v; i++) {
      const name = v.subject ?? v.card?.title;
      if (typeof name === "string")
        return name
          .replace(/[\s\u0000-\u001f\u007f]+/gu, " ")
          .trim()
          .slice(0, 64);
      const ref = v.target ?? v.origin;
      if (!ref) break;
      v = sources.get(ref.record_id)?.versions[ref.revision - 1];
    }
    return null;
  }
  function delta(kind, id, left, right) {
    const overlap = Math.min(left.length, right.length);
    for (let i = 0; i < overlap; i++) {
      if (hash(left[i]) !== hash(right[i])) {
        conflicts.push({
          kind,
          id,
          first_different_revision: i + 1,
          destination_versions: left.length,
          source_versions: right.length,
        });
        return [];
      }
    }
    const extra = right.slice(left.length);
    if (extra.length) {
      const stamp = (v) => v.updated_at ?? v.saved_at;
      changed.push({
        kind,
        id,
        label: labelFor(right.at(-1)),
        from: left.length,
        to: right.length,
        ...(day ? { outside_day: extra.filter((v) => deviceDay(stamp(v)) !== day).length } : {}),
      });
    }
    return extra;
  }
  const rows = new Map(merged.records.map((r) => [r.id, r]));
  for (const row of source.records) {
    const dest = rows.get(row.id);
    check(!dest || dest.kind === row.kind, "INVALID_LINK", "同一编号的记录类别不一致。");
    const extra = delta(row.kind, row.id, dest?.versions ?? [], row.versions);
    if (dest) dest.versions.push(...extra);
    else merged.records.push(structuredClone(row));
  }
  function notes(snapshot) {
    const result = new Map();
    for (const item of snapshot.learning.history) {
      if (!result.has(item.id)) result.set(item.id, []);
      result.get(item.id).push(item);
    }
    return result;
  }
  const previous = notes(merged);
  for (const [id, history] of notes(source)) delta("learning", id, previous.get(id) ?? [], history);
  if (conflicts.length)
    throw new CliError("SYNC_DIVERGED", "同一记录出现不同版本。双方都已保留，请先比较分歧。", { conflicts });
  for (const item of source.learning.history)
    if (item.revision > (previous.get(item.id)?.length ?? 0)) merged.learning.history.push(item);
  return { merged: validate(merged), changed };
}
export function deviceSnapshot() {
  const { mode } = readWorkspace();
  return mode === "empty" ? null : local(true);
}
export function install(before, after) {
  if (!before) {
    restore(after);
    return;
  }
  const lock = v2Path("write.lock");
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new CliError("WORKSPACE_BUSY", "档案正在写入，请稍后重新检查。");
  }
  try {
    const { state } = readWorkspace();
    check(hash(local(true)) === hash(before), "PREVIEW_CHANGED", "本机有新变化，请重新比较。");
    const ids = new Set(before.records.map((r) => r.id));
    const byId = new Map(after.records.map((r) => [r.id, r]));
    const unrelated = new Set(state.records.filter((r) => !ids.has(r.id)).map((r) => r.id));
    check(
      after.records.every((r) => !unrelated.has(r.id)),
      "INVALID_LINK",
      "与本机私有记录编号冲突。",
    );
    const records = state.records.map((r) => (ids.has(r.id) ? byId.get(r.id) : r));
    records.push(...after.records.filter((r) => !ids.has(r.id)));
    const stateFile = v2Path("state.json");
    // Write research before its dependent notes. Both operations only append, so
    // interruption leaves a valid prefix and a repeated restore safely completes it.
    if (hash(before.records) !== hash(after.records)) {
      writeJsonAtomic(v2Path("state.prev.json"), state);
      writeJsonAtomic(stateFile, { ...state, records, generation: state.generation + 1 });
    }
    if (hash(before.learning) !== hash(after.learning)) writeJsonAtomic(filename, after.learning);
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError("RESTORE_INTERRUPTED", "取回未完成，已有内容已保留，请重试以补齐剩余版本。");
  } finally {
    fs.rmdirSync(lock);
  }
}

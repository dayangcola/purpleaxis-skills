import assert from "node:assert/strict";
import test from "node:test";
import { deviceDay, merge, todayResearch } from "../purpleaxis-twin-plan/scripts/learning-merge.mjs";

const workspace_id = "97b4f4c7-9252-4794-8165-6cc73291f5c3";
const old = new Date(2026, 4, 3, 12).toISOString();
const now = new Date(2026, 4, 6, 12).toISOString();
const data = (records) => ({ workspace_id, records, learning: { version: 1, workspace_id, history: [] } });
function research(id) {
  const first = {
    subject: id,
    scope: "行业研究",
    question: "供给？",
    judgment: "待核实",
    horizon: "一年",
    open_items: [],
    proposed_at: old,
    updated_at: old,
  };
  return { id, kind: "research", versions: [first, { ...first, reason: "初步核实", judgment: "新判断" }] };
}
test("今日证据仅带上引用所需的旧版本，不夹带其他旧研究或后来的无关版本", () => {
  const base = research("甲项目");
  const proof = {
    kind: "evidence",
    id: "e1",
    versions: [
      {
        target: { record_id: base.id, revision: 1 },
        source_kind: "user_excerpt",
        verification: "not_independently_verified",
        summary: "材料",
        effect: "unclear",
        open_items: [],
        fingerprint: "aa",
        updated_at: now,
      },
    ],
  };
  const today = todayResearch(data([base, research("乙项目"), proof]), deviceDay(now));
  const { changed, merged } = merge(null, today, deviceDay(now));
  assert.deepEqual(
    changed.map((r) => [r.kind, r.label, r.to, r.outside_day]),
    [
      ["research", "甲项目", 1, 1],
      ["evidence", "甲项目", 1, 0],
    ],
  );
  assert.deepEqual(merge(merged, today).changed, []);
  assert.equal(merge(data([base]), today).merged.records[0].versions.length, 2);
});
test("同一研究今天更新时列出此前版本，拒绝独立工作区和同版本分歧", () => {
  const row = research("丙项目");
  row.versions[1].updated_at = now;
  const snapshot = todayResearch(data([row]), deviceDay(now));
  assert.equal(merge(null, snapshot, deviceDay(now)).changed[0].outside_day, 1);
  const fork = structuredClone(snapshot);
  fork.records[0].versions[1].judgment = "不同结论";
  assert.throws(() => merge(snapshot, fork), { code: "SYNC_DIVERGED" });
  assert.throws(() => merge(snapshot, { ...fork, workspace_id: "deac8ae0-2bb6-48cf-9c0a-9a2a3f6297cd" }), {
    code: "OTHER_WORKSPACE",
  });
});

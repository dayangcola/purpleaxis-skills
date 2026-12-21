// Read-only. Only Twin Plan receives this module. No model calls or network requests.
import { CliError, current, digest, readJsonSafe, readWorkspace, v2Path } from "./workspace.mjs";
import { shape } from "./journal-schema.mjs";
const allowed = {
  research: ["subject", "scope", "question", "judgment", "horizon", "open_items", "proposed_at"],
  method: ["subject", "steps", "failure_condition"],
  evidence: ["summary", "effect", "verification", "source_kind", "published_at", "event_at", "open_items"],
  review: ["basis", "finding", "lesson", "execution"],
  rule: ["scope", "content", "reach"],
};
const hash = (value) => digest(JSON.stringify(value));
const fingerprint = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const validId = (s) => typeof s === "string" && /^[a-f0-9]{20}$/.test(s);
const text = (n) => (s) =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  s.length <= n &&
  !/[\u0000-\u001f]|pa_at_|-----BEGIN .*PRIVATE KEY|Bearer\s+\S+|sk-[A-Za-z0-9_-]{16,}/i.test(s);
const list = (fn, max) => (a) => Array.isArray(a) && a.length > 0 && a.length <= max && a.every(fn);
const unique = (a) => new Set(a).size === a.length;
const kinds = list((k) => Object.hasOwn(allowed, k), 5);
const validRefs = (refs) => list(fingerprint, 12)(refs) && unique(refs);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const validCard = (c) =>
  shape(c, {
    title: text(64),
    task: text(200),
    limits: text(360),
    findings: list(
      (f) =>
        shape(f, {
          kind: (k) => ["explicit", "inference", "counterexample", "method"].includes(k),
          statement: text(480),
          refs: validRefs,
        }),
      10,
    ),
    open_questions: list(text(240), 5),
  });
const refsFor = (c) => [...new Set(c.findings.flatMap((f) => f.refs))];
function check(ok, code = "INVALID_INPUT", msg = "请核对归纳范围、字段与引用编号。") {
  if (!ok) throw new CliError(code, msg);
}
function sourceIndex(state, byRecord, previousFamily) {
  const records = new Map(state.records.map((r) => [r.id, r]));
  const corrected = new Set(
    state.records.filter((r) => r.kind === "evidence").map((r) => current(r).corrects?.record_id),
  );
  const rows = [];
  for (const r of state.records) {
    if (!Object.hasOwn(allowed, r.kind) || corrected.has(r.id)) continue;
    const d = current(r);
    if (r.kind === "rule" && d.status !== "confirmed") continue;
    const review = r.kind === "rule" ? records.get(d.origin.record_id) : null;
    const target = review ? current(review).target : d.target;
    const root = target ? records.get(target.record_id) : r;
    // Never follow a plan into holdings, an obsolete thesis, or a corrected item.
    if (
      !root ||
      !["research", "method"].includes(root.kind) ||
      (target && target.revision !== root.versions.length)
    )
      continue;
    const supporting = (review ? current(review) : d).evidence ?? [];
    if (supporting.some((ref) => corrected.has(ref.record_id))) continue;
    const fields = Object.fromEntries(
      allowed[r.kind].filter((k) => d[k] !== undefined).map((k) => [k, d[k]]),
    );
    const family = hash([state.workspace_id, root.id]).slice(0, 20);
    const ref = hash([state.workspace_id, r.id, r.versions.length, fields]);
    const row = { ref, family, kind: r.kind, revision: r.versions.length, updated_at: d.updated_at, fields };
    rows.push(row);
    byRecord.set(r.id, row);
    if (r.kind === "research") {
      for (const [i, old] of r.versions.slice(0, -1).entries()) {
        const prior = Object.fromEntries(
          allowed.research.filter((k) => old[k] !== undefined).map((k) => [k, old[k]]),
        );
        previousFamily.set(hash([state.workspace_id, r.id, i + 1, prior]), family);
      }
    }
  }
  return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.ref.localeCompare(b.ref));
}
const filename = v2Path("agent-learning.json");
export function load({ mode, state } = readWorkspace()) {
  check(mode !== "legacy", "UPGRADE_REQUIRED", "仅发现旧档案，请先预览升级，不会自动迁移。");
  const store = readJsonSafe(filename, { version: 1, workspace_id: state.workspace_id, history: [] });
  return inspectLearning(state, store);
}
export function inspectLearning(state, store) {
  check(
    store.version === 1 && store.workspace_id === state.workspace_id && Array.isArray(store.history),
    "INVALID_ARCHIVE",
    "归纳档案不匹配，已保留原件。",
  );
  const latest = new Map();
  for (const item of store.history) {
    check(
      shape(item, {
        id: validId,
        revision: positive,
        card: validCard,
        confirmed: fingerprint,
        saved_at: text(50),
        related: (refs) => Array.isArray(refs) && refs.every(fingerprint),
      }) && item.revision === (latest.get(item.id)?.revision ?? 0) + 1,
      "INVALID_ARCHIVE",
      "归纳档案损坏，已保留原件。",
    );
    latest.set(item.id, item);
  }
  const byRecord = new Map(),
    previousFamily = new Map();
  const rows = sourceIndex(state, byRecord, previousFamily),
    byRef = new Map(rows.map((r) => [r.ref, r]));
  const related = (card) => {
    const families = new Set(refsFor(card).map((k) => byRef.get(k)?.family));
    return rows
      .filter((r) => families.has(r.family))
      .map((r) => r.ref)
      .sort();
  };
  function status(item) {
    const missing = refsFor(item.card).filter((k) => !byRef.has(k));
    const newer = related(item.card).filter((k) => !item.related.includes(k));
    const removed = item.related.filter((k) => !byRef.has(k));
    return {
      id: item.id,
      revision: item.revision,
      title: item.card.title,
      saved_at: item.saved_at,
      state: missing.length ? "source_changed" : newer.length || removed.length ? "review_needed" : "current",
      missing: missing.length,
      new_related: newer.length,
      removed_related: removed.length,
    };
  }
  return { store, latest, rows, byRef, related, status, byRecord, previousFamily };
}

export {
  allowed,
  hash,
  fingerprint,
  validId,
  text,
  kinds,
  validRefs,
  positive,
  validCard,
  refsFor,
  check,
  filename,
};

// Return a local binding, never the private record. Callers must build an independent
// public draft. Re-check after the user confirms to catch changed evidence.
export function bindPublication(note, publication) {
  check(shape(note, { id: validId, revision: positive }));
  const data = load();
  const item = data.latest.get(note.id);
  check(
    item && item.revision === note.revision && data.status(item).state === "current",
    "REVIEW_REQUIRED",
    "找不到当前有效版本，或相关依据已变化。请先复核本地归纳。",
  );
  const fields = [
    publication.title,
    publication.domain,
    ...publication.tasks,
    publication.example,
    publication.limits,
  ];
  const serialized = fields.join(" ");
  check(
    !/\b(?:[a-f0-9]{20,}|(?:research|method|rule|review|evidence)_[a-f0-9-]+)\b|-----BEGIN .*PRIVATE KEY|Bearer\s+\S+|sk-[A-Za-z0-9_-]{16,}/i.test(
      serialized,
    ),
    "PRIVATE_CONTENT",
    "公开稿可能含私人编号或凭证，请移除并重新核对。",
  );
  const compact = (s) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{P}]+/gu, "");
  const publicText = compact(serialized);
  const privateTexts = [
    ...item.card.findings.map((f) => f.statement),
    ...item.card.open_questions,
    ...data.related(item.card).flatMap((k) => Object.values(data.byRef.get(k).fields).flat()),
  ];
  for (const body of privateTexts) {
    if (typeof body !== "string") continue;
    const snippet = compact(body);
    check(
      snippet.length < 10 || !publicText.includes(snippet),
      "PRIVATE_CONTENT",
      "发现归纳或资料原句。请单独撰写脱敏公开稿。",
    );
  }
  return hash([data.store.workspace_id, note, item.confirmed, item.card, data.related(item.card)]);
}

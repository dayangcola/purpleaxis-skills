import { CliError, current, readWorkspace } from "./workspace.mjs";
import { editable, journalKinds, normalize, ref, same, shape } from "./journal-schema.mjs";
const text = (v) => typeof v === "string" && !!v.trim();
const equal = (a, b) => text(a) && text(b) && normalize(a) === normalize(b);
const view = (r, revision = r.versions.length) => ({
  record_id: r.id,
  revision,
  kind: r.kind,
  item: r.versions[revision - 1],
});
const count = (v) => Number.isSafeInteger(v) && v >= 0;

export function context(query) {
  if (
    !shape(
      query,
      {},
      {
        origin: ref,
        question: text,
        record_id: text,
        revision: (v) => count(v) && v > 0,
        subject: text,
        scope: text,
        kind: (v) => journalKinds.includes(v) || v === "plan",
        offset: count,
      },
    ) ||
    (query.revision && !query.record_id) ||
    (!query.record_id && !query.kind)
  )
    throw new CliError("INVALID_QUERY", "请指定记录编号，或给出查询类型和范围。");
  const { state } = readWorkspace();
  const { record_id, revision, kind, subject, scope, offset = 0 } = query;
  const result = { ok: true, generation: state.generation };
  function page(rows) {
    const next = offset + 10;
    return {
      items: rows.slice(offset, next),
      total: rows.length,
      truncated: rows.length > next,
      next_offset: rows.length > next ? next : null,
    };
  }
  if (query.origin) {
    if (kind !== "rule" || record_id || subject || scope || query.question)
      throw new CliError("INVALID_QUERY", "复盘规则管理请单独提供来源引用。");
    const source = state.records.find((r) => r.kind === "review" && r.id === query.origin.record_id);
    if (!source?.versions[query.origin.revision - 1]) throw new CliError("INVALID_TARGET", "找不到复盘。");
    const linked = state.records.filter((r) => r.kind === "rule" && same(current(r).origin, query.origin));
    return { ...result, rule_history: page(linked.map((r) => view(r))) };
  }
  if (query.question && kind !== "research") throw new CliError("INVALID_QUERY", "问题仅用于研究查询。");
  const rules = (forSubject, forScope) =>
    state.records
      .filter((r) => {
        if (r.kind !== "rule") return false;
        const d = current(r);
        return (
          d.status === "confirmed" &&
          equal(d.scope, forScope) &&
          (d.reach === "scope" || equal(d.subject, forSubject))
        );
      })
      .map((r) => view(r));
  const records = state.records.filter((r) => {
    if (record_id)
      return (
        r.id === record_id && (!kind || kind === r.kind) && (journalKinds.includes(r.kind) || r.kind === "plan")
      );
    const d = current(r);
    return (
      Object.hasOwn(editable, kind) &&
      r.kind === kind &&
      (!subject || equal(d.subject, subject)) &&
      (!scope || equal(d.scope, scope)) &&
      (!query.question || equal(d.question, query.question))
    );
  });
  if (!record_id && kind === "rule" && scope && subject) return { ...result, rules: page(rules(subject, scope)) };
  if (!record_id && !Object.hasOwn(editable, kind))
    throw new CliError("INVALID_QUERY", "规则查询需指定对象和范围，其他关联项需提供编号。");
  if (record_id && !records.length) throw new CliError("ITEM_NOT_FOUND", "没有找到对应记录。");
  if (records.length !== 1 || (!record_id && !subject)) {
    const candidates = records
      .map((r) => {
        const { subject, scope, updated_at, status, question } = current(r);
        return { record_id: r.id, revision: r.versions.length, subject, scope, updated_at, status, question };
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.record_id.localeCompare(b.record_id));
    return {
      ...result,
      match: records.length > 1 ? "ambiguous" : records.length ? "index" : "none",
      candidates: page(candidates),
      ...(kind === "research" && subject && scope ? { rules: page(rules(subject, scope)) } : {}),
    };
  }
  const record = records[0];
  const selected = view(record, revision);
  const d = selected.item;
  if (
    !d ||
    (query.question && !equal(query.question, d.question)) ||
    (subject && !equal(d.subject ?? d.symbol, subject)) ||
    (scope && !equal(d.scope, scope))
  )
    throw new CliError("INVALID_TARGET", "版本、对象或范围不匹配。");
  const links = state.records
    .filter((r) => ["evidence", "review", "run"].includes(r.kind) && same(current(r).target, selected))
    .map((r) => view(r));
  const superseded = new Map(
    links.filter((x) => x.item.corrects).map((x) => [x.item.corrects.record_id, x.record_id]),
  );
  for (const link of links) if (superseded.has(link.record_id)) link.corrected_by = superseded.get(link.record_id);
  return {
    ...result,
    match: "matched",
    record: selected,
    current_revision: record.versions.length,
    ...(record.kind === "rule" ? { current_status: current(record).status } : {}),
    ...(record.kind === "research" ? { rules: page(rules(d.subject, d.scope)) } : {}),
    ...(["research", "experiment", "plan"].includes(record.kind) ? { related: page(links) } : {}),
  };
}

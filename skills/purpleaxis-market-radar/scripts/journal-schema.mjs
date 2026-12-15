// Shared by read-only bundles and writers. Check persisted links as well as incoming values.
const text = (v) => typeof v === "string" && v.trim().length > 0;
const list = (v) => Array.isArray(v) && v.every(text);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const one =
  (...values) =>
  (v) =>
    values.includes(v);
function time(v) {
  if (!text(v) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(v)) return false;
  const date = v.slice(0, 10);
  return Number.isFinite(Date.parse(v)) && new Date(date).toISOString().slice(0, 10) === date;
}
const positive = (v) => Number.isSafeInteger(v) && v > 0;
export const same = (a, b) => a.record_id === b.record_id && a.revision === b.revision;
export const normalize = (value) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
export function shape(value, required, optional = {}) {
  return (
    object(value) &&
    Object.entries(required).every(([k, f]) => Object.hasOwn(value, k) && f(value[k])) &&
    Object.keys(value).every(
      (k) => Object.hasOwn(required, k) || (Object.hasOwn(optional, k) && optional[k](value[k])),
    )
  );
}
export const ref = (v) => shape(v, { record_id: text, revision: positive });
export const editable = {
  research: [
    { subject: text, scope: text, question: text, judgment: text, horizon: text, open_items: list },
    { proposed_at: time },
  ],
  lesson: [
    { subject: text, exercise: text, next_step: text, status: one("in_progress", "completed") },
    { feedback: text },
  ],
  method: [{ subject: text, steps: (v) => list(v) && v.length > 0, next_step: text }, { failure_condition: text }],
  experiment: [
    {
      subject: text,
      hypothesis: text,
      window: text,
      parameters: list,
      data_availability: text,
      sample: text,
      baseline: text,
    },
    { costs: text, failure_condition: text, gaps: list },
  ],
};
const schemas = {
  ...editable,
  evidence: [
    {
      target: ref,
      source_kind: one("user_excerpt", "primary", "media", "other"),
      verification: one("not_independently_verified", "primary_checked"),
      summary: text,
      effect: one("supports", "contradicts", "neutral", "unclear"),
      open_items: list,
      fingerprint: text,
    },
    { original_source_id: text, source_ref: text, published_at: text, event_at: text, corrects: ref },
  ],
  review: [
    {
      target: ref,
      basis: one("user_report", "evidence", "unknown"),
      finding: text,
      execution: one("followed", "deviated", "unknown", "not_applicable"),
      trade: one("traded", "not_traded", "unknown"),
      outcome: one("profit", "loss", "flat", "unknown", "not_applicable"),
    },
    { evidence: (v) => Array.isArray(v) && v.every(ref), lesson: text },
  ],
  rule: [
    {
      origin: ref,
      scope: text,
      content: text,
      reach: one("subject", "scope"),
      status: one("candidate", "confirmed", "withdrawn"),
    },
    { subject: text, withdrawn_at: time },
  ],
  run: [
    {
      target: ref,
      data_version: text,
      conditions: text,
      output_ref: text,
      source: one("user_report", "host_receipt"),
    },
    { summary: text },
  ],
};
export const journalKinds = Object.keys(schemas);
export function validEntry(kind, data, previous) {
  const [required, optional] = schemas[kind];
  if (
    !shape(
      data,
      { ...required, updated_at: time, ...(previous && kind !== "rule" ? { reason: text } : {}) },
      optional,
    )
  )
    return false;
  if (
    previous &&
    kind !== "rule" &&
    (!Object.hasOwn(editable, kind) ||
      data.subject !== previous.subject ||
      data.scope !== previous.scope ||
      data.proposed_at !== previous.proposed_at)
  )
    return false;
  if (kind === "research") return time(data.proposed_at);
  if (kind === "rule") {
    if ((data.reach === "subject") !== !!data.subject || (data.status === "withdrawn") !== !!data.withdrawn_at)
      return false;
    if (!previous) return data.status !== "withdrawn";
    return (
      same(data.origin, previous.origin) &&
      ["subject", "scope", "reach", "content"].every((k) => data[k] === previous[k]) &&
      (previous.status === "candidate"
        ? data.status !== "candidate"
        : previous.status === "confirmed" && data.status === "withdrawn")
    );
  }
  if (kind === "review")
    return (
      (data.trade === "traded"
        ? data.outcome !== "not_applicable"
        : data.outcome === (data.trade === "not_traded" ? "not_applicable" : "unknown")) &&
      (data.basis !== "evidence" || !!data.evidence?.length)
    );
  if (kind === "evidence")
    return data.verification !== "primary_checked" || (data.source_kind === "primary" && !!data.source_ref);
  return true;
}
export function validLinks(records) {
  const index = new Map(records.map((r) => [r.id, r]));
  function resolve(target, kinds) {
    const record = index.get(target.record_id);
    return record && kinds.includes(record.kind) && record.versions[target.revision - 1];
  }
  for (const record of records) {
    if (!journalKinds.includes(record.kind)) continue;
    const data = record.versions.at(-1);
    if (record.kind === "rule") {
      const review = resolve(data.origin, ["review"]);
      const source = review && resolve(review.target, ["research", "plan"]);
      if (!source || (data.subject && data.subject !== (source.subject ?? source.symbol))) return false;
    }
    if (record.kind === "run" && !resolve(data.target, ["experiment"])) return false;
    if (["evidence", "review"].includes(record.kind)) {
      if (!resolve(data.target, ["research", "plan"])) return false;
      for (const link of data.corrects ? [data.corrects] : (data.evidence ?? [])) {
        const evidence = resolve(link, ["evidence"]);
        if (!evidence || link.record_id === record.id || !same(evidence.target, data.target)) return false;
      }
    }
  }
  return true;
}

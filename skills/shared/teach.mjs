// Twin Plan only. Local discovery returns categories and version-bound references, never excerpts.
// The host agent interprets selected records; no extra model or remote storage is needed.
import { shape, normalize } from "./journal-schema.mjs";
import { load, check, hash, text, validRefs } from "./learning-store.mjs";

const topics = [
  ["策略与回测", /回测|换样本|样本外|交易成本|滑点|均线|backtest/i],
  ["客户与续约", /续约|续费|留存|使用量|流失率|复购|renewal|retention/i],
  ["订单与交付", /订单|签约|交付|合同|验收|履约|backlog/i],
  ["盈利与回款", /应收|现金流|回款|扣非|利润|现金转换|cash flow/i],
  ["价格与估值", /估值|安全边际|折现|市盈率|赔率|valuation/i],
  ["产业链与竞争", /行业|产业链|上游|下游|替代|竞争|产能|库存|份额|壁垒/],
  ["风险与改判", /反证|证伪|改判|回撤|风险|失效|止损|风控/],
];
const compact = (s) => normalize(s).replace(/[\s\p{P}\p{Cf}]/gu, "");
const eligible = (r) => r?.kind === "research" || r?.kind === "review";
function selected(data, refs) {
  const rows = refs.map((ref) => data.byRef.get(ref));
  check(rows.every(eligible), "SOURCE_CHANGED", "仅支持当前研究和相关复盘，请重新筛选。");
  return rows;
}
function signature(r) {
  const f = r.fields;
  return compact(r.kind === "research" ? f.judgment : [f.finding, f.lesson].filter(Boolean).join(" "));
}
// Multiple reviews, copied records, and repeated subjects must not inflate the count.
function independent(rows, data) {
  const roots = new Map(data.rows.filter((r) => r.kind === "research").map((r) => [r.family, r]));
  const cases = new Set(),
    subjects = new Set(),
    contents = new Set();
  for (const r of rows) {
    const root = roots.get(r.family);
    if (
      !root ||
      !data.practice.independent(r.family) ||
      cases.has(data.practice.group(r.family)) ||
      (r.kind === "review" && r.fields.basis === "unknown")
    )
      continue;
    const subject = compact(root.fields.subject),
      body = signature(r);
    if (!subject || !body || subjects.has(subject) || contents.has(body)) continue;
    cases.add(data.practice.group(r.family));
    subjects.add(subject);
    contents.add(body);
  }
  return cases.size;
}

export function distill(data, input) {
  check(
    shape(
      input,
      {},
      {
        all_research_reviews: (v) => v === true,
        refs: validRefs,
        query: text(100),
        offset: (v) => Number.isSafeInteger(v) && v >= 0,
      },
    ) && [input.all_research_reviews, input.refs, input.query].filter(Boolean).length === 1,
  );
  const rows = input.refs
    ? selected(data, input.refs)
    : data.rows.filter(
        (r) =>
          eligible(r) &&
          (!input.query || normalize(Object.values(r.fields).flat().join(" ")).includes(normalize(input.query))),
      );
  const groups = new Map();
  for (const row of rows) {
    const labels = topics.filter(([, re]) => re.test(signature(row))).map(([name]) => name);
    for (const label of labels.length ? labels : ["其他判断"]) {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(row);
    }
  }
  const offset = input.offset ?? 0;
  const candidates = [...groups]
    .map(([topic, group]) => {
      const count = independent(group, data);
      return {
        topic,
        case_count: count,
        record_count: group.length,
        stage: count >= 2 && topic !== "其他判断" ? "compare" : "inspect_only",
        items: group
          .slice(offset, offset + 12)
          .map(({ kind, ref, family, revision }) => ({ kind, ref, family, revision })),
      };
    })
    .sort((a, b) => b.case_count - a.case_count);
  return {
    record_count: rows.length,
    candidates,
    next_offset: candidates.some((g) => g.record_count > offset + 12) ? offset + 12 : null,
  };
}

// Anchor every hint to the new entry. Return references only, never publish or save a draft.
export function growth(data, input) {
  check(shape(input, { record_id: text(128), revision: (v) => Number.isSafeInteger(v) && v > 0 }));
  const anchor = data.byRecord.get(input.record_id);
  check(
    anchor && anchor.revision === input.revision && ["research", "review", "evidence"].includes(anchor.kind),
    "SOURCE_CHANGED",
    "该条记录已变化或不属于有效研究，请重新核对。",
  );
  const result = { anchor: anchor.ref, candidates: [], revisit: [], published: false };
  if (anchor.kind === "review" && anchor.fields.basis === "unknown") return result;
  const family = data.rows.filter((r) => r.family === anchor.family);
  const root = family.find((r) => r.kind === "research");
  if (!root) return result;
  const conflict = family.some((r) => r.kind === "evidence" && r.fields.effect === "contradicts");
  for (const item of data.latest.values()) {
    const state = data.status(item);
    if (["current", "paused"].includes(state.state)) continue;
    if (
      item.related.some((ref) => data.byRef.get(ref)?.family === anchor.family) ||
      item.related.some((ref) => data.previousFamily.get(ref) === anchor.family)
    ) {
      result.revisit.push({ id: item.id, revision: item.revision, state: state.state });
    }
  }
  result.counterevidence = conflict;
  if (conflict || result.revisit.length || !data.practice.independent(anchor.family)) return result;
  if (anchor.kind === "evidence" && anchor.practice_role !== "self") return result;
  const seed = anchor.kind === "evidence" ? root : anchor;
  const disputed = new Set(
    data.rows.filter((r) => r.kind === "evidence" && r.fields.effect === "contradicts").map((r) => r.family),
  );
  const usable = data.rows.filter(
    (r) =>
      eligible(r) &&
      data.practice.independent(r.family) &&
      r.fields.basis !== "unknown" &&
      !disputed.has(r.family),
  );
  const subjects = new Map(
    usable.filter((r) => r.kind === "research").map((r) => [r.family, compact(r.fields.subject)]),
  );
  const topicsFor = (r) => topics.filter(([, re]) => re.test(signature(r))).map(([name]) => name);
  for (const topic of topicsFor(seed)) {
    const related = usable.filter((r) => topicsFor(r).includes(topic));
    const others = related.filter(
      (r) =>
        r.family !== anchor.family &&
        (!anchor.practice_role ||
          normalize(data.rows.find((v) => v.family === r.family && v.kind === "research")?.fields.scope ?? "") ===
            normalize(root.fields.scope)),
    );
    const peers = others.filter(
      (r) =>
        subjects.get(r.family) &&
        subjects.get(r.family) !== subjects.get(anchor.family) &&
        signature(r) !== signature(seed),
    );
    if (!peers.length) continue;
    const seen = new Set([subjects.get(anchor.family)]),
      contents = new Set([signature(seed)]);
    const refs = [seed.ref];
    const groups = new Set([data.practice.group(seed.family)]);
    for (const peer of peers) {
      if (
        groups.has(data.practice.group(peer.family)) ||
        seen.has(subjects.get(peer.family)) ||
        contents.has(signature(peer))
      )
        continue;
      groups.add(data.practice.group(peer.family));
      seen.add(subjects.get(peer.family));
      contents.add(signature(peer));
      refs.push(peer.ref);
      if (refs.length === 12) break;
    }
    if (refs.length > 1) result.candidates.push({ topic, refs, stage: "compare" });
  }
  return result;
}

export function bindTeaching(sources, publication) {
  check(shape(sources, { support: validRefs }, { counterexamples: validRefs }));
  const refs = [...sources.support, ...(sources.counterexamples ?? [])];
  check(validRefs(refs) && publication.knowledge_refs?.length === 0);
  const data = load(),
    rows = selected(data, refs);
  const support = rows.slice(0, sources.support.length);
  check(
    !support.some((r) => r.kind === "review" && r.fields.basis === "unknown"),
    "REVIEW_REQUIRED",
    "来源未明的复盘只能作为待核实线索。",
  );
  check(
    rows.every((r) => !data.practice.stale.has(r.family)),
    "REVIEW_REQUIRED",
    "练习依据已变化，请先复核。",
  );
  const count = independent(support, data);
  check(
    count >= 2,
    "MORE_CASES_REQUIRED",
    "自动归纳至少需要两个不同案例的支持。单例可留作观察，请勿把反例计为支持。",
  );
  const families = new Set(rows.map((r) => r.family));
  const related = data.rows.filter((r) => families.has(r.family));
  const outgoing = [
    publication.title,
    publication.domain,
    ...publication.tasks,
    publication.example,
    publication.limits,
  ]
    .join(" ")
    .normalize("NFKC");
  const visible = compact(outgoing);
  const reject = "疑似含有案例名称、私人原句、编号或联系信息，请重新脱敏。";
  check(
    !/[a-f0-9]{20,}|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b|微信|账号|我的仓位|我的账户|身份证|银行卡|电话|手机号|邮箱|\d{7,}/iu.test(
      outgoing,
    ),
    "PRIVATE_CONTENT",
    reject,
  );
  for (const row of related.filter(eligible)) {
    if (row.kind === "research") {
      const name = compact(row.fields.subject);
      check(name.length < 2 || !visible.includes(name), "PRIVATE_CONTENT", reject);
    }
    for (const original of Object.values(row.fields).flat()) {
      if (typeof original !== "string") continue;
      const source = compact(original);
      if (source.length >= 8 && visible.includes(source)) check(false, "PRIVATE_CONTENT", reject);
      for (let i = 0; i + 12 <= source.length; i++)
        check(!visible.includes(source.slice(i, i + 12)), "PRIVATE_CONTENT", reject);
    }
  }
  return {
    case_count: count,
    counterexamples: sources.counterexamples?.length ?? 0,
    digest: hash([data.store.workspace_id, sources, related.map((r) => r.ref).sort()]),
  };
}

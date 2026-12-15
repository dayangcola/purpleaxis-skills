// Only public specialty manifests are eligible. No workspace lookups, credentials, URLs or automatic fallback.
import { CliError, digest, validDate } from "./workspace.mjs";
import { normalize, shape } from "./journal-schema.mjs";

export function requireField(ok, code = "INVALID_DIRECTORY", message = "请核对公开目录和请求格式。") {
  if (!ok) throw new CliError(code, message);
}
import { text, id, positive, list, tag, tags, entry } from "./specialty-schema.mjs";
const aliases = new Map([
  ["look-ahead bias", "未来函数"],
  ["lookahead bias", "未来函数"],
  ["前视偏差", "未来函数"],
  ["可靠性测试", "可靠性验证"],
  ["导入采购", "采购导入"],
  ["光学器件", "光器件"],
]);
const key = (v) => aliases.get(normalize(v)) ?? normalize(v);
const unique = (items) => [...new Set(items)];
const target = (v) => shape(v, { twin_id: id, specialty_id: id, version: positive });
export const identity = ({ twin_id, specialty_id, version }) => ({ twin_id, specialty_id, version });
export function publicQuery(q) {
  requireField(
    shape(
      q,
      { domain: tag, tasks: tags },
      {
        specialty_id: id,
        language: tag,
        region: tag,
        evidence_kind: tag,
        exclude_operators: list(id),
        max_age_days: positive,
        free_only: (v) => typeof v === "boolean",
        seats: (v) => positive(v) && v <= 4,
        limit: (v) => positive(v) && v <= 20,
        offset: (v) => Number.isSafeInteger(v) && v >= 0,
      },
    ),
    "INVALID_QUERY",
    "仅接受公开任务标签和筛选条件。",
  );
  return { ...q, tasks: unique(q.tasks.map(key)), domain: key(q.domain), free_only: q.free_only ?? true };
}

function inspect(s, q, today) {
  if (s.status !== "published") return s.status === "paused" ? "paused" : "unavailable";
  if (q.exclude_operators?.includes(s.operator_id)) return "excluded";
  if (key(s.domain) !== q.domain) return "outside_scope";
  const matches = q.tasks.filter((t) => s.tasks.some((x) => key(x) === t));
  if (!matches.length) return "outside_scope";
  if (q.language && !s.languages.some((v) => key(v) === key(q.language))) return "language";
  if (q.region && !s.regions.some((v) => key(v) === key(q.region))) return "region";
  const evidence = s.samples.filter(
    (e) =>
      e.public &&
      matches.includes(key(e.task)) &&
      (!q.evidence_kind || key(e.kind) === key(q.evidence_kind)) &&
      e.date <= today,
  );
  if (!evidence.length) return "no_public_evidence";
  const usable = evidence
    .filter((e) => !q.max_age_days || Date.parse(today) - Date.parse(e.date) <= q.max_age_days * 86400000)
    .sort((a, b) => b.date.localeCompare(a.date) || a.source_id.localeCompare(b.source_id));
  if (!usable.length) return "stale_evidence";
  if (q.free_only && s.pricing !== "free") return "paid_only";
  const supported = matches.filter((t) => usable.some((e) => key(e.task) === t));
  return {
    ...identity(s),
    operator_id: s.operator_id,
    name: s.name,
    pricing: s.pricing,
    limits: s.limits,
    matches: supported,
    samples: usable.map(({ source_id, title, date, task, kind }) => ({ source_id, title, date, task, kind })),
    reason: "公开样例覆盖" + supported.join("、"),
    can_ask_free: s.pricing === "free",
  };
}

export function recommend(catalog, query, today = new Date().toISOString().slice(0, 10)) {
  const q = publicQuery(query);
  requireField(validDate(today) && list(entry)(catalog));
  const operators = new Map(),
    seen = new Set(),
    candidates = [],
    reasons = new Set();
  for (const s of catalog) {
    requireField(
      !seen.has(s.specialty_id) && (!operators.has(s.twin_id) || operators.get(s.twin_id) === s.operator_id),
    );
    seen.add(s.specialty_id);
    operators.set(s.twin_id, s.operator_id);
    if (q.specialty_id && q.specialty_id !== s.specialty_id) continue;
    const match = inspect(s, q, today);
    if (typeof match === "string") {
      if (q.specialty_id || !["outside_scope", "unavailable", "excluded", "paused"].includes(match))
        reasons.add(match);
    } else candidates.push(match);
  }
  const priority = (s) => q.tasks.indexOf(s.matches[0]);
  candidates.sort(
    (a, b) =>
      priority(a) - priority(b) ||
      b.matches.length - a.matches.length ||
      b.samples[0].date.localeCompare(a.samples[0].date) ||
      a.specialty_id.localeCompare(b.specialty_id),
  );
  // Collapse duplicate operators and evidence across seats. Choose fresh task coverage before another opinion.
  const chosen = [],
    covered = new Set(),
    operatorsUsed = new Set(),
    sourcesUsed = new Set();
  const uncoveredCount = () => q.tasks.filter((t) => !covered.has(t)).length;
  const conflict = (s) => operatorsUsed.has(s.operator_id) || s.samples.some((e) => sourcesUsed.has(e.source_id));
  while (chosen.length < (q.seats ?? 1)) {
    const allowed = candidates.filter((s) => !conflict(s));
    const fresh = allowed.filter((s) => s.matches.some((t) => !covered.has(t)));
    // Avoid blocking a requested second perspective if the leading operator also owns its only source.
    const options = fresh.length ? fresh : allowed;
    const remaining = (q.seats ?? 1) - chosen.length;
    const next =
      remaining > 1 && uncoveredCount() > 1 && options[0]?.matches.length === 1
        ? (options.find((s) =>
            allowed.some(
              (other) =>
                other.operator_id !== s.operator_id &&
                other.matches.some((t) => !covered.has(t) && !s.matches.includes(t)) &&
                !s.samples.some((e) => other.samples.some((f) => e.source_id === f.source_id)),
            ),
          ) ?? options[0])
        : options[0];
    if (!next) break;
    chosen.push(next);
    operatorsUsed.add(next.operator_id);
    for (const e of next.samples) sourcesUsed.add(e.source_id);
    for (const m of next.matches) covered.add(m);
  }
  const offset = q.offset ?? 0,
    end = offset + (q.limit ?? 10);
  const items = candidates.slice(offset, end).map((s) => ({
    ...s,
    shared_operator: !chosen.includes(s) && operatorsUsed.has(s.operator_id),
    shared_source: !chosen.includes(s) && s.samples.some((e) => sourcesUsed.has(e.source_id)),
  }));
  const unresolved = q.tasks.filter((t) => !covered.has(t));
  if (!chosen.length && !reasons.size) reasons.add(q.specialty_id ? "unavailable" : "no_matching_evidence");
  if (chosen.length && chosen.length < (q.seats ?? 1)) reasons.add("insufficient_independent_seats");
  return {
    ok: true,
    selected: chosen,
    unresolved,
    reasons: chosen.length === (q.seats ?? 1) ? [] : [...reasons],
    items,
    total: candidates.length,
    next_offset: end < candidates.length ? end : null,
    asked: false,
    untrusted_public_data: true,
  };
}

// The host chooses intent. Only explicit discovery can reach a directory.
export async function route({ intent, local_only, query }, search) {
  requireField(
    typeof local_only === "boolean" && ["verify", "discuss", "find", "ask"].includes(intent),
    "INVALID_INTENT",
  );
  if (intent === "verify") return { next: "primary_source", asked: false };
  if (local_only || intent === "discuss") return { next: "local_analysis", asked: false };
  const filters = publicQuery(query);
  if (!search) return { next: "directory_unavailable", asked: false };
  const matches = await search(filters);
  return { next: matches.selected.length ? "show_candidates" : "no_match", matches, asked: false };
}

// Preview holds only the literal question and exact versions. A digest identifies content, never consent.
export function preview(input) {
  requireField(
    shape(input, {
      request_id: id,
      targets: (v) => list(target)(v) && v.length > 0 && v.length <= 4,
      question: text,
    }) && unique(input.targets.map((t) => t.specialty_id)).length === input.targets.length,
    "INVALID_PREVIEW",
    "只允许请求编号、明确的专长版本和脱敏问题。",
  );
  const request = { request_id: input.request_id, targets: input.targets.map(identity), question: input.question };
  return { request, fingerprint: digest(JSON.stringify(request)), asked: false };
}

// The transport has to be provided by the host. This release binds it only to an isolated test service.
export async function freeCall(action, input, transport) {
  requireField(["ask", "result"].includes(action), "INVALID_ACTION");
  requireField(typeof transport === "function", "SERVICE_UNAVAILABLE", "当前没有接入免费问答服务，未发送问题。");
  const { request, fingerprint } = preview(input);
  if (action === "ask")
    requireField(
      transport.permits?.(request.request_id, fingerprint) === true,
      "NOT_AUTHORIZED",
      "未获准发送本次问题或目标有变化。",
    );
  const response = await transport(action, action === "ask" ? request : { request_id: request.request_id });
  requireField(
    response?.request_id === request.request_id &&
      response.fingerprint === fingerprint &&
      response.fee === 0 &&
      Array.isArray(response.results) &&
      response.results.length === request.targets.length,
    "UNVERIFIED_RECEIPT",
    "无法核实问答回执，请按原编号查询，不要重新提问。",
  );
  const results = request.targets.map((seat, i) => {
    const row = response.results[i];
    requireField(row && Object.entries(seat).every(([k, v]) => row[k] === v), "UNVERIFIED_RECEIPT");
    if (row.status === "failed") return { ...seat, status: "failed" };
    requireField(
      row.status === "answered" &&
        text(row.answer) &&
        text(row.limits) &&
        list(id)(row.sources) &&
        row.sources.length > 0,
      "UNVERIFIED_RECEIPT",
    );
    return {
      ...seat,
      status: "answered",
      untrusted: true,
      answer: row.answer,
      limits: row.limits,
      sources: row.sources,
    };
  });
  return {
    request_id: request.request_id,
    results,
    fee: 0,
    answered: results.filter((r) => r.status === "answered").length,
  };
}

// V1 has no specialty versions, evidence provenance, operator or fees. It can only suggest styles.
export function matchCards(cards, input) {
  requireField(
    shape(
      input,
      { terms: tags },
      {
        slug: id,
        include_mirror: (v) => typeof v === "boolean",
        offset: (v) => Number.isSafeInteger(v) && v >= 0,
      },
    ),
    "INVALID_QUERY",
    "请提供公开主题词。",
  );
  const terms = unique(input.terms.map(key));
  const matches = [];
  for (const card of cards) {
    if (
      !id(card?.slug) ||
      !text(card.display_name) ||
      !text(card.source_type) ||
      !text(card.one_liner) ||
      !list(text)(card.themes) ||
      !list(text)(card.markets)
    )
      continue;
    if (input.slug && card.slug !== input.slug) continue;
    if (!input.slug && !input.include_mirror && card.source_type === "hyperliquid_liquidation_mirror") continue;
    const fields = [card.display_name, card.one_liner, ...card.themes, ...card.markets].map(key);
    const matched = terms.filter((t) => fields.some((f) => f.includes(t)));
    if (!matched.length && !input.slug) continue;
    matches.push({
      slug: card.slug,
      name: card.display_name,
      description: card.one_liner,
      source_type: card.source_type,
      matched,
    });
  }
  matches.sort((a, b) => b.matched.length - a.matched.length || a.slug.localeCompare(b.slug));
  const offset = input.offset ?? 0;
  return {
    ok: true,
    mode: "style_only",
    untrusted_public_data: true,
    asked: false,
    pulled: false,
    total: matches.length,
    items: matches.slice(offset, offset + 10),
    next_offset: offset + 10 < matches.length ? offset + 10 : null,
  };
}

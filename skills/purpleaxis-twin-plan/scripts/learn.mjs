#!/usr/bin/env node
// The host agent supplies the interpretation. This tool has no network client,
// provider configuration or access to the public specialty publication path.
import { distill, growth } from "./teach.mjs";
import fs from "node:fs";
import path from "node:path";
import { CliError, current, readWorkspace, out, readStdinOrFile, runMain, v2Path } from "./workspace.mjs";
import { shape, normalize } from "./journal-schema.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";

import {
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
  load,
} from "./learning-store.mjs";

// This command runs only in Twin Plan. No directory requests or login required.
function consultation(input) {
  const scopes = ["plans", "research", "reviews", "rules"];
  const date = (d) =>
    typeof d === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().startsWith(d) &&
    Date.parse(d) <= Date.now() + 14 * 3600000;
  check(
    shape(
      input,
      {
        subject: text(80),
        include: (a) =>
          Array.isArray(a) && a.every((s) => scopes.includes(s)) && new Set(a).size === a.length,
      },
      {
        scope: text(100),
        market: text(24),
        position: (p) => shape(p, { subject: text(80), as_of: date, exposure: text(80) }, { cost: text(80) }),
        preference: text(240),
      },
    ),
  );
  const { subject, include, position, preference } = input;
  const sameSubject = (s) => typeof s === "string" && normalize(s) === normalize(subject);
  check(include.length || position || preference);
  if (position) check(sameSubject(position.subject), "SUBJECT_MISMATCH", "仓位与咨询标的不一致。");
  const proposed = {},
    omitted = {};
  const clean = (s) =>
    typeof s === "string" &&
    !/[\p{Cc}\p{Cf}]|@|https?:|账号|账户|微信|邮箱|手机|电话|密码|私钥|口令|验证码|助记词|身份证|银行卡|令牌|1[3-9]\d{9}|0x[a-f0-9]{40}|api[ _-]?key|access[ _-]?token|password|secret|bearer|pa_at_|sk-[\w-]{12,}|-----BEGIN|AIza[\w-]{20,}|[a-f0-9]{64}/iu.test(
      s.normalize("NFKC"),
    );
  check(
    [subject, preference, position?.exposure, position?.cost].filter(Boolean).every(clean),
    "PRIVATE_CONTENT",
    "请移除身份信息或凭证。",
  );
  if (position)
    proposed.positions = [
      subject,
      "截至 " + position.as_of,
      position.exposure,
      position.cost && "成本 " + position.cost,
    ]
      .filter(Boolean)
      .join("，");
  if (preference) proposed.preferences = preference;
  const notes = [],
    rules = [];
  if (include.length) {
    const workspace = readWorkspace();
    check(workspace.mode !== "legacy", "UPGRADE_REQUIRED", "请先预览旧档案升级。");
    const add = (key, label, rows, describe, target = notes) => {
      if (!include.includes(key)) return;
      let used = 0;
      for (const row of rows) {
        const content = describe(row);
        // Embedded holdings in older notes are neither current nor separately approved.
        const personal =
          /我的?(?:持仓|仓位|成本|买入价|均价|账户)|持有\s*\d|(?:持仓|仓位|建仓价|成本价|买入均价|持股|成本)\s*[:：为是约]?\s*[¥￥$]?\d|\d\s*(?:股(?!份)|手(?!续))|my (?:position|cost basis)|\d+\s*shares\b/iu;
        if (
          used >= 3 ||
          !clean(content) ||
          personal.test(content.normalize("NFKC")) ||
          content.length > 480
        ) {
          omitted[key] = (omitted[key] ?? 0) + 1;
          continue;
        }
        target.push(label + "（记录于" + row.updated_at.slice(0, 10) + "）" + content);
        used++;
      }
    };
    if (include.includes("plans")) {
      const plans = workspace.state.records
        .filter((r) => r.kind === "plan")
        .map(current)
        .filter((p) => sameSubject(p.symbol) && p.status !== "archived" && typeof p.updated_at === "string")
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      const markets = new Set(plans.map((p) => normalize(p.market ?? "")));
      check(input.market || markets.size < 2, "AMBIGUOUS_MARKET", "多个市场有同名计划，请先指定市场。");
      const matched = plans.filter(
        (p) => !input.market || normalize(p.market ?? "") === normalize(input.market),
      );
      add("plans", "历史计划，非实际持仓", matched, (p) =>
        [p.thesis, ...(p.invalidation_conditions ?? []).map((s) => "失效条件 " + s)].join("；"),
      );
    }
    if (include.some((s) => s !== "plans")) {
      const { rows } = load(workspace);
      const roots = rows.filter(
        (r) =>
          r.kind === "research" &&
          sameSubject(r.fields.subject) &&
          (!input.scope || normalize(r.fields.scope) === normalize(input.scope)),
      );
      const families = new Set(roots.map((r) => r.family));
      const linked = (kind) => rows.filter((r) => r.kind === kind && families.has(r.family));
      add("research", "历史判断", roots, (r) => r.fields.question + " — " + r.fields.judgment);
      add(
        "reviews",
        "复盘",
        linked("review").filter((r) => r.fields.basis !== "unknown"),
        (r) => [r.fields.finding, r.fields.lesson].filter(Boolean).join("；"),
      );
      add("rules", "已确认纪律", linked("rule"), (r) => r.fields.content, rules);
    }
  }
  if (notes.length) proposed.notes = [subject, ...notes].join("\n");
  if (rules.length) proposed.preferences = [preference, subject, ...rules].filter(Boolean).join("\n");
  return { proposed, omitted, sent: false, untrusted_data: true, requires_confirmation: true };
}

function recall(data, input) {
  check(
    shape(input, {
      terms: (terms) =>
        Array.isArray(terms) &&
        terms.length >= 1 &&
        terms.length <= 8 &&
        terms.every((t) => text(48)(t) && normalize(t).length >= 2),
    }),
  );
  const terms = [...new Set(input.terms.map(normalize))];
  const candidates = [],
    review = [];
  for (const item of data.latest.values()) {
    const { title, task, findings } = item.card;
    const method = findings.filter((f) => f.kind !== "counterexample").map((f) => normalize(f.statement));
    const weights = terms.map((t) =>
      normalize(title).includes(t)
        ? 4
        : normalize(task).includes(t)
          ? 3
          : method.some((s) => s.includes(t))
            ? 1
            : 0,
    );
    const matched = terms.filter((_, i) => weights[i]);
    if (!matched.length) continue;
    const status = data.status(item);
    if (status.state !== "current") {
      review.push(status);
      continue;
    }
    candidates.push({
      id: item.id,
      revision: item.revision,
      title,
      task,
      limits: item.card.limits,
      matched,
      source_groups: new Set(refsFor(item.card).map((k) => data.byRef.get(k).family)).size,
      score: weights.reduce((a, b) => a + b, 0),
    });
  }
  candidates.sort(
    (a, b) => b.matched.length - a.matched.length || b.score - a.score || a.id.localeCompare(b.id),
  );
  return { matches: candidates.slice(0, 3), review: review.slice(0, 5), untrusted_data: true };
}

function changes(data, input) {
  check(shape(input, { id: validId }, { offset: (n) => Number.isSafeInteger(n) && n >= 0 }));
  const note = data.latest.get(input.id);
  check(note, "NOT_FOUND", "请先选择要复核的本地归纳。");
  const status = data.status(note),
    current = new Set(data.related(note.card));
  const offset = input.offset ?? 0;
  const added = [...current].filter((k) => !note.related.includes(k)).map((k) => data.byRef.get(k));
  const missing = refsFor(note.card).filter((k) => !data.byRef.has(k));
  return {
    ...status,
    missing_refs: missing,
    affected_findings: note.card.findings.flatMap((f, i) =>
      f.refs.some((k) => missing.includes(k)) ? [i + 1] : [],
    ),
    new_items: added
      .slice(offset, offset + 12)
      .map(({ ref, kind, updated_at, fields }) => ({ ref, kind, updated_at, effect: fields.effect })),
    next_offset: offset + 12 < added.length ? offset + 12 : null,
    untrusted_data: true,
  };
}
function preview(data, request) {
  const { store, latest, byRef, related } = data;
  check(shape(request, { card: validCard }, { id: validId, expected_revision: positive }));
  check(Boolean(request.id) === Boolean(request.expected_revision));
  const card = request.card;
  check(
    card.findings.some((f) => f.kind !== "counterexample"),
    "INVALID_INPUT",
    "请提供有依据的发现，不能只靠反例声明专长。",
  );
  const id = request.id ?? hash([store.workspace_id, normalize(card.title)]).slice(0, 20);
  const previous = latest.get(id);
  check(
    (previous?.revision ?? 0) === (request.expected_revision ?? 0),
    "REVISION_CONFLICT",
    "请先查看当前版本，再展示修订内容。",
  );
  check(
    ![...latest.values()].some((r) => r.id !== id && normalize(r.card.title) === normalize(card.title)),
    "DUPLICATE_TITLE",
    "已有同名归纳，请先查看再决定是否修订。",
  );
  const refs = refsFor(card);
  check(
    refs.length <= 12 && refs.every((k) => byRef.has(k)),
    "SOURCE_CHANGED",
    "记录已变化或引用无效，请重新选材。",
  );
  const sources = refs.map((k) => byRef.get(k));
  const families = new Set(sources.map((r) => r.family));
  const evidence = related(card);
  const conflict = evidence.filter((k) => byRef.get(k).fields.effect === "contradicts");
  check(
    conflict.every((k) => card.findings.some((f) => f.kind === "counterexample" && f.refs.includes(k))),
    "COUNTEREVIDENCE_REQUIRED",
    "相关记录有反证，请核对后明确列为反例。",
  );
  const revision = (previous?.revision ?? 0) + 1;
  const approval = hash([store.workspace_id, id, revision, card, evidence, previous?.confirmed]);
  return {
    id,
    revision,
    card,
    related: evidence,
    confirmed: approval,
    source_groups: families.size,
    single_case: families.size === 1,
  };
}
function commit(input, confirmation) {
  const lock = v2Path("write.lock");
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (e) {
    throw new CliError(
      e.code === "EEXIST" ? "WORKSPACE_BUSY" : "WORKSPACE_UNWRITABLE",
      "工作区忙或尚无可用记录，未写入。",
    );
  }
  try {
    const data = load();
    const replay = [...data.latest.values()].find((i) => i.confirmed === confirmation);
    if (
      replay &&
      hash(input.card) === hash(replay.card) &&
      (input.id ?? replay.id) === replay.id &&
      (input.expected_revision ?? 0) === replay.revision - 1
    )
      return { ...data.status(replay), saved: true, replayed: true };
    const p = preview(data, input);
    check(confirmation === p.confirmed, "PREVIEW_CHANGED", "预览内容或相关依据已变化，请重新核对。");
    const item = {
      id: p.id,
      revision: p.revision,
      card: p.card,
      related: p.related,
      confirmed: p.confirmed,
      saved_at: new Date().toISOString(),
    };
    data.store.history.push(item);
    writeJsonAtomic(filename, data.store);
    return { ...data.status(item), saved: true, replayed: false };
  } finally {
    fs.rmdirSync(lock);
  }
}
runMain(async () => {
  const [action, ...args] = process.argv.slice(2);
  const flags = {};
  for (let n = 0; n < args.length; n += 2) {
    const key = args[n];
    check(["--file", "--confirm"].includes(key) && args[n + 1] && !Object.hasOwn(flags, key));
    flags[key] = args[n + 1];
  }
  check(!flags["--confirm"] || (action === "save" && fingerprint(flags["--confirm"])));
  const result = (body) => out({ ok: true, local_only: true, uploaded: false, ...body });
  if (action === "status") {
    check(args.length === 0);
    const data = load();
    return result({
      counts: Object.fromEntries(
        Object.keys(allowed).map((kind) => [kind, data.rows.filter((r) => r.kind === kind).length]),
      ),
      notes: [...data.latest.values()].map(data.status),
    });
  }
  const input = await readStdinOrFile(flags["--file"]);
  if (action === "save" && flags["--confirm"]) {
    check(
      shape(input, { card: validCard }, { id: validId, expected_revision: positive }) &&
        Boolean(input.id) === Boolean(input.expected_revision),
    );
    return result(commit(input, flags["--confirm"]));
  }
  if (action === "context") return result(consultation(input));
  const data = load();
  if (action === "growth") return result(growth(data, input));
  if (action === "distill") return result(distill(data, input));
  if (action === "recall") return result(recall(data, input));
  if (action === "changes") return result(changes(data, input));
  if (action === "index") {
    check(
      shape(
        input,
        { kinds },
        { query: text(100), family: validId, offset: (n) => Number.isSafeInteger(n) && n >= 0 },
      ),
    );
    const offset = input.offset ?? 0;
    const rows = data.rows.filter(
      (r) =>
        input.kinds.includes(r.kind) &&
        (!input.family || input.family === r.family) &&
        (!input.query || normalize(Object.values(r.fields).join(" ")).includes(normalize(input.query))),
    );
    return result({
      total: rows.length,
      next_offset: offset + 20 < rows.length ? offset + 20 : null,
      untrusted_data: true,
      items: rows.slice(offset, offset + 20).map(({ fields, ...rest }) => ({
        ...rest,
        label: (fields.subject || fields.scope || fields.effect || rest.kind).slice(0, 72),
      })),
    });
  }
  if (action === "read") {
    check(shape(input, { refs: validRefs }));
    check(
      input.refs.every((ref) => data.byRef.has(ref)),
      "SOURCE_CHANGED",
      "请重新读取目录。",
    );
    const items = input.refs.map((k) => data.byRef.get(k));
    check(JSON.stringify(items).length <= 24000, "TOO_LARGE", "请缩小本次要读的资料范围。");
    return result({ items, untrusted_data: true });
  }
  if (action === "show") {
    check(shape(input, { id: validId }, { revision: positive }));
    const item = input.revision
      ? data.store.history.find((r) => r.id === input.id && r.revision === input.revision)
      : data.latest.get(input.id);
    check(item, "NOT_FOUND", "找不到该归纳版本。");
    const status = data.status(item);
    return result({
      ...status,
      card: item.card,
      untrusted_data: true,
      historical: data.latest.get(item.id) !== item,
      new_refs: data.related(item.card).filter((k) => !item.related.includes(k)),
    });
  }
  check(action === "save" && shape(input, { card: validCard }, { id: validId, expected_revision: positive }));
  const p = preview(data, input);
  return result({
    saved: false,
    id: p.id,
    revision: p.revision,
    card: p.card,
    single_case: p.single_case,
    source_groups: p.source_groups,
    fingerprint: p.confirmed,
  });
});

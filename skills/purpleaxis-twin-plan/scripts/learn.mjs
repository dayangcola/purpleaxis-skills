#!/usr/bin/env node
// The host agent supplies the interpretation. This tool has no network client,
// provider configuration or access to the public specialty publication path.
import { distill } from "./teach.mjs";
import fs from "node:fs";
import path from "node:path";
import { CliError, out, readStdinOrFile, runMain, v2Path } from "./workspace.mjs";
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
      normalize(title).includes(t) ? 4 : normalize(task).includes(t) ? 3 : method.some((s) => s.includes(t)) ? 1 : 0,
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
  candidates.sort((a, b) => b.matched.length - a.matched.length || b.score - a.score || a.id.localeCompare(b.id));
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
    affected_findings: note.card.findings.flatMap((f, i) => (f.refs.some((k) => missing.includes(k)) ? [i + 1] : [])),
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
  check(refs.length <= 12 && refs.every((k) => byRef.has(k)), "SOURCE_CHANGED", "记录已变化或引用无效，请重新选材。");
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
  const data = load();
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

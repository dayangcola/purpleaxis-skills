import { randomUUID } from "node:crypto";
import { CliError, current, digest, isObject, out, parseFlags, readStdinOrFile, runMain } from "./workspace.mjs";
import { commitOperation } from "./workspace-write.mjs";
import { editable, normalize, ref, same, shape, validEntry, validLinks } from "./journal-schema.mjs";

function check(condition, code = "INVALID_CHANGE", message = "请核对操作、字段和取值。") {
  if (!condition) throw new CliError(code, message);
}
const pointer = (r) => ({ record_id: r.id, revision: r.versions.length });
const text = (v) => typeof v === "string" && !!v.trim();
const only = (value, keys) => isObject(value) && Object.keys(value).every((k) => keys.includes(k));
const refs = (v) => Array.isArray(v) && v.every(ref);

function apply(request, role) {
  const validOperationId = (v) => text(v) && /^[a-zA-Z0-9_-]{1,96}$/.test(v);
  check(
    validOperationId(request?.operation_id),
    "INVALID_REQUEST",
    "operation_id 仅允许 1–96 位英文字母、数字、下划线或短横线，不含空格。",
  );
  check(
    shape(request, {
      contract: (v) => v === "pa.local.v2",
      operation_id: validOperationId,
      expected: refs,
      changes: (v) => Array.isArray(v) && v.length > 0 && v.every(isObject),
    }),
    "INVALID_REQUEST",
    "请核对本地请求格式。",
  );
  const { contract, operation_id, expected, changes } = request;
  return commitOperation(operation_id, { role, request }, (state) => {
    const now = new Date().toISOString();
    const records = new Map(state.records.map((r) => [r.id, r]));
    const checked = new Set();
    for (const e of expected) {
      const record = records.get(e.record_id);
      check(!checked.has(e.record_id));
      check(record, "ITEM_NOT_FOUND", "找不到预期记录。");
      if (!same(pointer(record), e))
        throw new CliError("REVISION_CONFLICT", "记录已变化，请重新核对。", {
          current_revision: record.versions.length,
        });
      checked.add(e.record_id);
    }
    const created = [],
      updated = [],
      duplicates = [];
    function resolve(target, kinds, historical = false) {
      check(
        ref(target) && checked.has(target.record_id),
        "EXPECTED_REQUIRED",
        "请提供目标编号、版本及 expected 当前版本。",
      );
      const record = records.get(target.record_id);
      check(
        kinds.includes(record.kind) && record.versions[target.revision - 1],
        "INVALID_TARGET",
        "类型或历史版本不匹配。",
      );
      check(historical || same(pointer(record), target), "REVISION_CONFLICT", "只能修改当前版本。");
      return record;
    }
    function add(kind, data, record) {
      const version = { ...data, updated_at: now };
      check(validEntry(kind, version, record && current(record)));
      const dest = record ?? { kind, id: kind + "_" + randomUUID(), versions: [] };
      dest.versions.push(version);
      if (!record) state.records.push(dest);
      (record ? updated : created).push({ ...pointer(dest), kind });
      return pointer(dest);
    }
    const writable = role === "start" ? ["lesson", "method", "experiment"] : Object.keys(editable);
    for (const change of changes) {
      const { op, target, ...fields } = change;
      if (op === "create") {
        check(only(change, ["op", "kind", "data"]) && writable.includes(fields.kind) && isObject(fields.data));
        const data = { ...fields.data };
        check(!Object.hasOwn(data, "updated_at"));
        if (fields.kind === "research" && !Object.hasOwn(data, "proposed_at")) data.proposed_at = now;
        add(fields.kind, data);
        continue;
      }
      if (op === "revise") {
        const record = resolve(target, writable);
        const { patch, reason } = fields;
        check(only(fields, ["patch", "reason"]) && text(reason) && isObject(patch));
        const old = current(record);
        check(
          !Object.keys(patch).some((k) => ["subject", "scope", "proposed_at", "updated_at", "reason"].includes(k)),
        );
        check(
          Object.keys(patch).some((k) => JSON.stringify(old[k]) !== JSON.stringify(patch[k])),
          "NO_CHANGE",
          "没有可保存的差异。",
        );
        add(record.kind, { ...old, ...patch, reason }, record);
        continue;
      }
      check(!["updated_at", "fingerprint"].some((k) => Object.hasOwn(fields, k)));
      if (op === "record_run") {
        resolve(target, ["experiment"]);
        add("run", { target, ...fields });
        continue;
      }
      check(role === "twin-plan", "UNSUPPORTED_OPERATION", "此操作需要 Twin Plan。");
      if (op === "append_evidence") {
        resolve(target, ["research", "plan"], true);
        check(text(fields.summary));
        if (fields.corrects) resolve(fields.corrects, ["evidence"]);
        // A reprint is the same source, even if the URL and wording changed.
        const { reprint_of, practice, collaboration, ...evidence } = fields;
        check(!/^pa\.(practice|joint)\.v1:/.test(String(evidence.source_ref)), "INVALID_LINK");
        if (collaboration !== undefined) {
          check(shape(collaboration, {
            task_id: (v) => typeof v === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(v),
            role: (v) => ["self", "peer", "host"].includes(v),
          }));
          check(practice === undefined && !reprint_of && !fields.source_ref && !fields.original_source_id &&
            fields.verification === "not_independently_verified" &&
            fields.source_kind === (collaboration.role === "host" ? "other" : "user_excerpt"), "INVALID_LINK");
          resolve(target, ["research"]);
          // Store no service identifier, peer name or remote task payload. One task across revisions.
          evidence.source_ref = ["pa.joint.v1", collaboration.role, digest(collaboration.task_id)].join(":");
        }
        if (practice !== undefined) {
          check(shape(practice, { source: ref, role: (r) => ["self", "peer", "host"].includes(r) }));
          check(
            !reprint_of &&
              !fields.source_ref &&
              !fields.original_source_id &&
              fields.verification === "not_independently_verified" &&
              fields.source_kind === (practice.role === "host" ? "other" : "user_excerpt"),
            "INVALID_LINK",
          );
          resolve(target, ["research"]);
          const record = resolve(practice.source, ["lesson", "experiment", "run"]);
          if (record.kind === "run") {
            resolve(current(record).target, ["experiment"]);
            check(practice.role === (current(record).source === "host_receipt" ? "host" : "self"), "INVALID_LINK");
          }
          // Encode a reference, never the exercise text. Existing v2 archives accept source_ref.
          evidence.source_ref = [
            "pa.practice.v1",
            practice.role,
            record.id,
            practice.source.revision,
            digest(JSON.stringify(current(record))),
          ].join(":");
        }
        const identity = evidence.original_source_id ?? evidence.source_ref;
        check(identity === undefined || text(identity));
        const fingerprint = digest(
          JSON.stringify([
            identity?.trim() ?? null,
            identity ? null : normalize(fields.summary),
            fields.corrects?.record_id ?? null,
          ]),
        );
        const data = { target, ...evidence, fingerprint };
        check(validEntry("evidence", { ...data, updated_at: now }));
        if (reprint_of !== undefined) {
          const original = resolve(reprint_of, ["evidence"]);
          check(
            !fields.corrects && same(current(original).target, target),
            "INVALID_LINK",
            "转载必须与原证据对应同一版本。",
          );
          duplicates.push(pointer(original));
          continue;
        }
        const prior = state.records.find(
          (r) =>
            r.kind === "evidence" && same(current(r).target, target) && current(r).fingerprint === fingerprint,
        );
        if (prior) {
          check(
            (!practice && !collaboration) ||
              (current(prior).summary === data.summary &&
                current(prior).effect === data.effect &&
                JSON.stringify(current(prior).open_items) === JSON.stringify(data.open_items)),
            "PRACTICE_CONFLICT",
            "该来源已有不同摘要，请核对原证据后使用 corrects。",
          );
          duplicates.push(pointer(prior));
        } else add("evidence", data);
      } else if (op === "review") {
        const record = resolve(target, ["research", "plan"], true);
        const source = record.versions[target.revision - 1];
        const { rule, ...details } = fields;
        if (details.evidence !== undefined) {
          check(refs(details.evidence));
          for (const e of details.evidence) resolve(e, ["evidence"]);
        }
        const origin = add("review", { target, ...details });
        if (rule !== undefined) {
          check(
            only(rule, ["content", "scope", "reach", "confirmed"]) &&
              (rule.confirmed === undefined || typeof rule.confirmed === "boolean"),
          );
          const reach = rule.reach ?? "subject";
          add("rule", {
            origin,
            scope: rule.scope,
            reach,
            content: rule.content,
            status: rule.confirmed === true ? "confirmed" : "candidate",
            ...(reach === "subject" ? { subject: source.subject ?? source.symbol } : {}),
          });
        }
      } else if (op === "confirm_rule" || op === "withdraw_rule") {
        check(
          only(fields, ["confirmed"]) && fields.confirmed === true,
          "CONFIRMATION_REQUIRED",
          "需要本人明确确认。",
        );
        const record = resolve(target, ["rule"]);
        const action =
          op === "withdraw_rule" ? { status: "withdrawn", withdrawn_at: now } : { status: "confirmed" };
        add("rule", { ...current(record), ...action }, record);
      } else check(false);
    }
    check(validLinks(state.records), "INVALID_LINK", "引用必须属于同一目标和版本。");
    const unchanged = expected.filter((e) => same(pointer(records.get(e.record_id)), e));
    return {
      contract,
      operation_id,
      ok: true,
      generation: state.generation + 1,
      created,
      updated,
      unchanged,
      duplicates,
      local: "committed",
      remote: "not_requested",
      notification: "not_requested",
    };
  });
}
export function journalMain(role) {
  runMain(async () => {
    const [command, ...args] = process.argv.slice(2);
    const flags = parseFlags(args);
    check(
      command === "apply" && (args.length === 0 || (args.length === 2 && typeof flags.file === "string")),
      "INVALID_REQUEST",
      "使用 apply，从标准输入或 --file 读取 JSON。",
    );
    out(apply(await readStdinOrFile(flags.file), role));
  });
}

#!/usr/bin/env node
// Only explicitly supplied inputs are facts. Null is unknown, never false or zero.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

function number(value, key, min, max) {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} must be a number between ${min} and ${max}.`);
  }
  return value;
}

function position(value) {
  if (value == null || typeof value === "number") return number(value, "position_pct", 0, 100);
  const min = number(value.min, "position_pct.min", 0, 100);
  const max = number(value.max, "position_pct.max", 0, 100);
  if (min == null || max == null || min > max) throw new Error("Invalid position_pct range.");
  return { min, max };
}

function flag(value, key) {
  if (value == null) return null;
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean.`);
  return value;
}

function choice(value, key, options) {
  if (value == null || value === "unspecified") return null;
  if (!options.includes(value)) throw new Error(`Invalid ${key}.`);
  return value;
}

// Three-valued predicates. A known risk survives even if other evidence is missing.
const is = (v, expected) => (v == null ? null : v === expected);
const any = (...v) => (v.includes(true) ? true : v.includes(null) ? null : false);
const all = (...v) => (v.includes(false) ? false : v.includes(null) ? null : true);
const above = (v, threshold) => {
  if (v == null) return null;
  if (typeof v === "number") return v > threshold;
  return v.min > threshold ? true : v.max <= threshold ? false : null;
};

export function evaluatePlanFeatures(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Input must be a JSON object.");
  const action = choice(raw.action, "action", ["open", "add", "hold", "reduce", "exit", "research", "dca"]);
  const driver = choice(raw.driver, "driver", ["short_term_catalyst", "long_term_allocation", "dip_or_fomo"]);
  const underwater = choice(raw.underwater_plan, "underwater_plan", ["hard_stop", "hold_long_term", "add_more"]);
  const profit = choice(raw.profit_plan, "profit_plan", ["scale_out_or_trailing", "sell_all_on_small_gain"]);
  const source = choice(raw.info_source, "info_source", ["primary_verified", "secondary_media", "social_rumor"]);
  const pct = position(raw.position_pct);
  const leverage = number(raw.leverage, "leverage", 1, 200);
  const exposure =
    pct == null || leverage == null
      ? null
      : typeof pct === "number"
        ? pct * leverage
        : { min: pct.min * leverage, max: pct.max * leverage };
  const stop = flag(raw.has_hard_stop_price, "has_hard_stop_price");
  const timeStop = flag(raw.has_time_stop, "has_time_stop");
  const review = flag(raw.has_review_date, "has_review_date");
  const count = number(raw.invalidation_conditions_count, "invalidation_conditions_count", 0, 50);
  if (count != null && !Number.isInteger(count)) throw new Error("Expected an integer condition count.");
  const days = number(raw.binary_event_within_days, "binary_event_within_days", 0, 3650);
  const theme = number(raw.same_theme_exposure_pct, "same_theme_exposure_pct", 0, 1000);
  const months = number(raw.funds_needed_within_months, "funds_needed_within_months", 0, 1200);
  const long = driver === "long_term_allocation" || action === "dca";
  const entry = !["reduce", "exit", "hold"].includes(action);
  const noStop = is(stop, false);
  const leveraged = above(leverage, 1);
  const addMore = is(underwater, "add_more");
  const checks = [];
  const hits = [];
  let score = 15;
  function check(code, applies, predicate, fields, title, fix, points, severity = "high") {
    const status =
      action === "research" || !applies
        ? "not_applicable"
        : predicate == null
          ? "unknown"
          : predicate
            ? "hit"
            : "clear";
    const inputs = fields.split(" ");
    const missing = inputs.filter((k) => raw[k] == null || raw[k] === "unspecified");
    const uncertainRange =
      status === "unknown" && inputs.includes("position_pct") && pct != null && typeof pct === "object";
    checks.push({
      code,
      status,
      inputs,
      missing: status === "unknown" ? missing : [],
      ...(uncertainRange ? { range_note: "仓位仅提供区间，请结合上下界核对阈值与缺少的条件。" } : {}),
    });
    if (status === "hit") {
      hits.push({ code, title, fix, severity });
      score += points;
    }
  }

  check(
    "AP-01",
    entry && !long,
    all(
      is(driver, "short_term_catalyst"),
      any(noStop, is(timeStop, false), is(underwater, "hold_long_term"), addMore),
    ),
    "driver has_hard_stop_price has_time_stop underwater_plan",
    "短期判断缺少退出约束",
    "核对事件未兑现时的时间条件及退出依据。",
    28,
  );
  check(
    "AP-02",
    entry,
    all(
      any(is(driver, "dip_or_fomo"), flag(raw.buying_because_dropped_alot, "buying_because_dropped_alot")),
      is(count, 0),
    ),
    "driver buying_because_dropped_alot invalidation_conditions_count",
    "下跌或怕错过主导判断",
    "区分价格变化和原判断成立的证据。",
    18,
    "medium",
  );
  check(
    "AP-03",
    true,
    any(above(exposure, 30), all(above(exposure, 15), leveraged), all(above(exposure, 20), noStop, !long)),
    "position_pct leverage has_hard_stop_price",
    "单笔敞口触及检查阈值",
    "核对计算口径、合计敞口与本人设定的风险边界。",
    25,
  );
  check(
    "AP-04",
    entry,
    all(days == null ? null : days <= 7, any(leveraged, above(exposure, 20))),
    "binary_event_within_days leverage position_pct",
    "事件临近且存在杠杆或集中暴露",
    "补充事件结果不及预期时的影响。",
    20,
  );
  check(
    "AP-05",
    entry,
    addMore,
    "underwater_plan",
    "浮亏时计划继续加仓",
    "检查原判断是否已失效，以及累计投入的上限。",
    26,
  );
  check(
    "AP-06",
    entry,
    flag(raw.chasing_recent_surge, "chasing_recent_surge"),
    "chasing_recent_surge",
    "近期上涨影响判断",
    "核对除价格上涨外是否还有独立依据。",
    16,
    "medium",
  );
  check(
    "AP-07",
    entry,
    flag(raw.after_recent_big_loss, "after_recent_big_loss"),
    "after_recent_big_loss",
    "近期大额亏损后再次决策",
    "核对是否因急于回本改变原有规则。",
    30,
  );
  check(
    "AP-08",
    !long,
    any(is(profit, "sell_all_on_small_gain"), all(is(underwater, "hold_long_term"), noStop)),
    "profit_plan underwater_plan has_hard_stop_price",
    "盈亏处理可能不对称",
    "同时核对盈利与亏损时的原定处理依据。",
    15,
    "medium",
  );
  check(
    "AP-09",
    true,
    source == null ? null : source !== "primary_verified",
    "info_source",
    "关键信息缺少一手核验",
    "查找有时间和出处的原始披露。",
    source === "social_rumor" ? 18 : 10,
    source === "social_rumor" ? "high" : "medium",
  );
  check(
    "AP-10",
    true,
    above(theme, 40),
    "same_theme_exposure_pct",
    "同一主题暴露集中",
    "检查不同标的是否依赖同一个风险因子。",
    15,
    "medium",
  );
  check(
    "AP-11",
    true,
    any(
      all(long ? true : is(driver, "long_term_allocation"), any(leveraged, months == null ? null : months <= 6)),
      all(months == null ? null : months <= 3, above(exposure, 10)),
    ),
    "driver leverage funds_needed_within_months position_pct",
    "期限或杠杆与资金用途可能冲突",
    "核对资金使用时间和原计划的兑现周期。",
    20,
  );
  check(
    "AP-12",
    true,
    any(is(review, false), is(count, 0), all(!long, entry, noStop)),
    long || !entry
      ? "has_review_date invalidation_conditions_count"
      : "has_review_date invalidation_conditions_count has_hard_stop_price",
    "缺少复核或退出依据",
    "区分明确缺失的条件和仍未提供的信息。",
    20,
  );

  const unknown = checks.filter((c) => c.status === "unknown").map((c) => c.code);
  const verdict =
    action === "research"
      ? "NOT_APPLICABLE"
      : hits.some((h) => h.severity === "high")
        ? "HIGH_RISK_BLOCK"
        : hits.length
          ? "CAUTION_NEEDS_FIX"
          : unknown.length || !action
            ? "INSUFFICIENT_DATA"
            : "NO_CONFLICT_FOUND";
  return {
    ok: true,
    symbol: raw.symbol ?? null,
    action,
    effective_exposure_pct: exposure,
    risk_score_100: hits.length ? Math.min(100, score) : null,
    verdict,
    verdict_zh: {
      NOT_APPLICABLE: "仅跟踪研究，不适用交易检查",
      HIGH_RISK_BLOCK: "已发现重要风险，需复核依据",
      CAUTION_NEEDS_FIX: "已发现需要核对的条件",
      INSUFFICIENT_DATA: "信息不足，无法完成判断",
      NO_CONFLICT_FOUND: "已检查的条件中未发现冲突",
    }[verdict],
    liquidation_mirror_overlap:
      entry && action !== "research" && (addMore || (noStop && above(exposure, 25))) ? "HIGH" : null,
    anti_patterns_hit: hits,
    checks,
    unknown_checks: unknown,
    // Older consumers use this list for the five optional follow-up prompts.
    not_evaluated: unknown.filter((code) => ["AP-04", "AP-08", "AP-09", "AP-10", "AP-11"].includes(code)),
    missing_inputs: [...new Set([...(!action ? ["action"] : []), ...checks.flatMap((c) => c.missing)])],
    disclaimer: "规则仅反映已提供的信息，不是交易许可或亏损概率。",
  };
}

async function main() {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > 16384) throw new Error("Input exceeds 16 KiB.");
    chunks.push(chunk);
  }
  const raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  console.log(JSON.stringify(evaluatePlanFeatures(raw), null, 2));
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error(
      JSON.stringify({ ok: false, error: err instanceof SyntaxError ? "Invalid JSON." : err.message }),
    );
    process.exitCode = 1;
  });
}

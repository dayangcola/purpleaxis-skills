#!/usr/bin/env node
/**
 * Deterministic pre-trade risk & anti-pattern checker (zero external dependencies, Node >= 18).
 * Implements all 12 anti-patterns in references/anti-patterns.md. Patterns whose input features were not
 * provided are listed in `not_evaluated` so the agent knows to ask or judge them manually.
 *
 * Usage:
 *   node scripts/check-plan.mjs <<'EOF'
 *   {
 *     "symbol": "BTC",
 *     "position_pct": 40,                       // % of total capital for this trade
 *     "leverage": 3,                            // default 1
 *     "driver": "short_term_catalyst",          // short_term_catalyst | long_term_allocation | dip_or_fomo | unspecified
 *     "has_hard_stop_price": false,
 *     "has_time_stop": false,
 *     "has_review_date": false,
 *     "underwater_plan": "add_more",            // hard_stop | hold_long_term | add_more | unspecified
 *     "invalidation_conditions_count": 0,
 *     "buying_because_dropped_alot": true,
 *     "chasing_recent_surge": false,
 *     "after_recent_big_loss": false,
 *     "binary_event_within_days": 3,            // days until earnings / FOMC / ruling; omit if none known
 *     "profit_plan": "sell_all_on_small_gain",  // scale_out_or_trailing | sell_all_on_small_gain | unspecified
 *     "info_source": "social_rumor",            // primary_verified | secondary_media | social_rumor | unspecified
 *     "same_theme_exposure_pct": 60,            // total % of capital in highly correlated assets incl. this trade
 *     "funds_needed_within_months": 3           // when this money must be available again; omit if not known
 *   }
 *   EOF
 */

const MAX_STDIN_BYTES = 16 * 1024;

async function readStdinJson() {
  if (process.stdin.isTTY) {
    throw new Error("Pipe JSON plan features via stdin.");
  }
  const chunks = [];
  let total = 0;
  for await (const c of process.stdin) {
    total += c.length;
    if (total > MAX_STDIN_BYTES) throw new Error(`stdin exceeds ${MAX_STDIN_BYTES} bytes.`);
    chunks.push(c);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Input must be a JSON object.");
  }
  return parsed;
}

function has(raw, key) {
  return raw[key] !== undefined && raw[key] !== null && raw[key] !== "";
}

function num(raw, key, fallback, { min = -Infinity, max = Infinity } = {}) {
  if (!has(raw, key)) return fallback;
  const n = Number(raw[key]);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${key} must be a number between ${min} and ${max} (got ${JSON.stringify(raw[key])}).`);
  }
  return n;
}

export function evaluatePlanFeatures(raw) {
  const positionPct = num(raw, "position_pct", 0, { min: 0, max: 100 });
  const leverage = Math.max(1, num(raw, "leverage", 1, { min: 0, max: 200 }));
  const effectiveExposurePct = Math.round(positionPct * leverage * 10) / 10;
  const driver = String(raw.driver ?? "unspecified");
  const hasHardStop = Boolean(raw.has_hard_stop_price);
  const hasTimeStop = Boolean(raw.has_time_stop);
  const hasReviewDate = Boolean(raw.has_review_date);
  const underwaterPlan = String(raw.underwater_plan ?? "unspecified");
  const invalidationCount = num(raw, "invalidation_conditions_count", 0, { min: 0, max: 50 });

  const hits = [];
  const notEvaluated = [];
  let riskScore = 15;
  const hit = (code, title, severity, fix, score) => {
    hits.push({ code, title, severity, fix });
    riskScore += score;
  };

  // AP-01 短线买套变被动股东
  if (
    driver === "short_term_catalyst" &&
    (!hasHardStop || !hasTimeStop || underwaterPlan === "hold_long_term" || underwaterPlan === "add_more")
  ) {
    hit(
      "AP-01",
      "短线买套变被动股东",
      "high",
      "短期催化驱动的单子必须同时写死『硬止损价』与『时间止损（例如 N 天不兑现即走）』，严禁被套后临时改口拿长线。",
      28,
    );
  }

  // AP-02 把“跌多了”当安全边际
  if ((raw.buying_because_dropped_alot || driver === "dip_or_fomo") && invalidationCount === 0) {
    hit(
      "AP-02",
      "把『跌多了』当安全边际",
      "medium",
      "腰斩之后仍可再腰斩。请补写基本面企稳或右侧结构确认信号，不要仅凭历史高点跌幅抄底。",
      18,
    );
  }

  // AP-03 单笔有效敞口过重无退路
  if (effectiveExposurePct > 30 || (effectiveExposurePct > 15 && leverage > 1) || (effectiveExposurePct > 20 && !hasHardStop)) {
    hit(
      "AP-03",
      "单笔有效敞口过重无退路",
      "high",
      `当前单笔有效敞口达 ${effectiveExposurePct}%（仓位 ${positionPct}% × 杠杆 ${leverage}x）。建议压缩首仓，确保打穿止损时总账户净值回撤 <= 2%。`,
      25,
    );
  }

  // AP-04 事件前高倍赌单边
  if (has(raw, "binary_event_within_days")) {
    const days = num(raw, "binary_event_within_days", null, { min: 0, max: 3650 });
    if (days <= 7 && (leverage > 1 || effectiveExposurePct > 20)) {
      hit(
        "AP-04",
        "事件前高倍赌单边",
        "high",
        `距离财报 / 议息 / 裁决等二元事件仅 ${days} 天。事件前降杠杆或改为亏损封顶的小仓位试错，等事实落地再打主仓。`,
        20,
      );
    }
  } else {
    notEvaluated.push("AP-04");
  }

  // AP-05 浮亏逆势摊平
  if (underwaterPlan === "add_more") {
    hit(
      "AP-05",
      "浮亏逆势摊平陷阱（与链上爆仓镜像高度重合）",
      "high",
      "紫色轴线统计的 310 笔 Hyperliquid 大额强平样本中，83.9% 出现过浮亏逆势补仓（内部样本，非全市场结论）。改为：首仓未脱离成本区、逻辑未被验证前，禁止向下摊平。",
      26,
    );
  }

  // AP-06 FOMO 追高
  if (raw.chasing_recent_surge) {
    hit(
      "AP-06",
      "FOMO 极热拥挤追高",
      "medium",
      "先核查当前价位到最近结构支撑的止损距离，若潜在盈亏比不足 2.5:1，放弃追高等待回调。",
      16,
    );
  }

  // AP-07 大亏后报复性翻本
  if (raw.after_recent_big_loss) {
    hit(
      "AP-07",
      "大亏后报复性翻本冲动",
      "high",
      "立即触发 24 小时强制空仓冷却纪律！先对上一笔亏损做书面复盘，今天不开新仓。",
      30,
    );
  }

  // AP-08 小赚即跑、大亏死扛
  const profitPlan = String(raw.profit_plan ?? "unspecified");
  if (profitPlan === "sell_all_on_small_gain" || (underwaterPlan === "hold_long_term" && !hasHardStop)) {
    hit(
      "AP-08",
      "小赚即跑、大亏死扛",
      "medium",
      "开仓前同时定好分批 / 移动止盈规则与无条件硬止损线，让盈亏比至少 >= 1.5。",
      15,
    );
  } else if (profitPlan === "unspecified" && underwaterPlan === "unspecified") {
    notEvaluated.push("AP-08");
  }

  // AP-09 二手噪音当一手事实
  const infoSource = String(raw.info_source ?? "unspecified");
  if (infoSource === "social_rumor" || infoSource === "secondary_media") {
    hit(
      "AP-09",
      "二手噪音当一手事实",
      infoSource === "social_rumor" ? "high" : "medium",
      "下单前用一手信源（公告 / 财报 / 链上原文）核实买入理由；找不到官方出处一律按传闻处理。",
      infoSource === "social_rumor" ? 18 : 10,
    );
  } else if (infoSource === "unspecified") {
    notEvaluated.push("AP-09");
  }

  // AP-10 相关性伪分散
  if (has(raw, "same_theme_exposure_pct")) {
    const themePct = num(raw, "same_theme_exposure_pct", 0, { min: 0, max: 1000 });
    if (themePct > 40) {
      hit(
        "AP-10",
        "相关性伪分散",
        "medium",
        `同一风险因子（同赛道 / 同周期高 Beta）合计敞口约 ${themePct}%，流动性收紧时等同单吊。请按底层因子合并计算总敞口并设上限。`,
        15,
      );
    }
  } else {
    notEvaluated.push("AP-10");
  }

  // AP-11 流动性与被迫退出盲区
  if (has(raw, "funds_needed_within_months")) {
    const months = num(raw, "funds_needed_within_months", null, { min: 0, max: 1200 });
    if ((months <= 6 && driver === "long_term_allocation") || (months <= 3 && effectiveExposurePct > 10)) {
      hit(
        "AP-11",
        "流动性与被迫退出盲区",
        "high",
        `这笔钱 ${months} 个月内就要用，与标的兑现周期不匹配，容易在黎明前被迫割肉。请换成闲置资金或缩短持有计划。`,
        20,
      );
    }
  } else if (leverage > 1 && driver === "long_term_allocation") {
    hit(
      "AP-11",
      "流动性与被迫退出盲区",
      "high",
      "用带强平线的杠杆资金去做长周期逻辑，逻辑也许是对的，但可能先被强平出局。长线配置请去杠杆。",
      20,
    );
  } else {
    notEvaluated.push("AP-11");
  }

  // AP-12 无复盘锚点 / 缺少可检验的证伪退出线
  if (!hasReviewDate || invalidationCount < 1 || !hasHardStop) {
    const missing = [
      !hasHardStop ? "硬止损价" : null,
      invalidationCount < 1 ? "客观证伪条件" : null,
      !hasReviewDate ? "复盘日期" : null,
    ].filter(Boolean);
    hit(
      "AP-12",
      "缺少可检验的证伪退出线 / 复盘锚点",
      invalidationCount < 1 || !hasHardStop ? "high" : "medium",
      `下单前请补齐：${missing.join("、")}（例如 14 天 / 30 天 / 下季财报日回访，并写明到期必须看到的客观指标）。`,
      invalidationCount < 1 || !hasHardStop ? 20 : 8,
    );
  }

  const finalScore = Math.min(100, riskScore);
  const verdict = finalScore >= 65 ? "HIGH_RISK_BLOCK" : finalScore >= 40 ? "CAUTION_NEEDS_FIX" : "PASS_WITH_DISCIPLINE";
  const verdictZh = {
    HIGH_RISK_BLOCK: "高危：先别下单",
    CAUTION_NEEDS_FIX: "警惕：补齐条件再说",
    PASS_WITH_DISCIPLINE: "可以执行，但要守纪律",
  }[verdict];

  return {
    ok: true,
    symbol: String(raw.symbol ?? "UNKNOWN"),
    effective_exposure_pct: effectiveExposurePct,
    risk_score_100: finalScore,
    verdict,
    verdict_zh: verdictZh,
    liquidation_mirror_overlap:
      underwaterPlan === "add_more" || (!hasHardStop && effectiveExposurePct > 25)
        ? "HIGH"
        : hits.length >= 2
          ? "MODERATE"
          : "LOW",
    anti_patterns_hit: hits,
    not_evaluated: notEvaluated,
    not_evaluated_note:
      notEvaluated.length > 0
        ? "这些病症缺少输入特征，脚本未判定；请对照 references/anti-patterns.md 追问用户或人工判断。"
        : null,
    disclaimer: "规则化风险体检，不构成投资建议。",
  };
}

readStdinJson()
  .then((input) => {
    console.log(JSON.stringify(evaluatePlanFeatures(input), null, 2));
  })
  .catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    process.exit(1);
  });

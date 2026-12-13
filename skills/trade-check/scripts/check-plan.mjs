#!/usr/bin/env node
/**
 * Deterministic pre-trade risk & anti-pattern checker (zero external dependencies, Node >= 18).
 *
 * Usage:
 *   node scripts/check-plan.mjs <<'EOF'
 *   {
 *     "symbol": "BTC",
 *     "position_pct": 40,
 *     "leverage": 3,
 *     "driver": "short_term_catalyst",
 *     "has_hard_stop_price": false,
 *     "has_time_stop": false,
 *     "underwater_plan": "add_more",
 *     "invalidation_conditions_count": 0,
 *     "buying_because_dropped_alot": true,
 *     "after_recent_big_loss": false,
 *     "chasing_recent_surge": false
 *   }
 *   EOF
 */

async function readStdinJson() {
  if (process.stdin.isTTY) {
    console.error("Pipe JSON plan features via stdin.");
    process.exit(1);
  }
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function evaluatePlanFeatures(raw) {
  const positionPct = Number(raw.position_pct ?? 0);
  const leverage = Math.max(1, Number(raw.leverage ?? 1));
  const effectiveExposurePct = Math.round(positionPct * leverage * 10) / 10;
  const driver = String(raw.driver ?? "unspecified");
  const hasHardStop = Boolean(raw.has_hard_stop_price);
  const hasTimeStop = Boolean(raw.has_time_stop);
  const underwaterPlan = String(raw.underwater_plan ?? "unspecified");
  const invalidationCount = Number(raw.invalidation_conditions_count ?? 0);

  const hits = [];
  let riskScore = 15;

  if (
    driver === "short_term_catalyst" &&
    (!hasHardStop || !hasTimeStop || underwaterPlan === "hold_long_term" || underwaterPlan === "add_more")
  ) {
    hits.push({
      code: "AP-01",
      title: "短线买套变被动股东",
      severity: "high",
      fix: "短期催化驱动的单子必须同时写死『硬止损价』与『时间止损（例如 N 天不兑现即走）』，严禁被套后临时改口拿长线。",
    });
    riskScore += 28;
  }

  if (raw.buying_because_dropped_alot && invalidationCount === 0) {
    hits.push({
      code: "AP-02",
      title: "把『跌多了』当安全边际",
      severity: "medium",
      fix: "腰斩之后仍可再腰斩。请补写基本面企稳或右侧结构确认信号，不要仅凭历史高点跌幅抄底。",
    });
    riskScore += 18;
  }

  if (effectiveExposurePct > 30 || (effectiveExposurePct > 20 && !hasHardStop)) {
    hits.push({
      code: "AP-03",
      title: "单笔有效敞口过重无退路",
      severity: "high",
      fix: `当前单笔有效敞口达 ${effectiveExposurePct}%（仓位 ${positionPct}% × 杠杆 ${leverage}x）。建议压缩首仓，确保打穿止损时总账户净值回撤 <= 2%。`,
    });
    riskScore += 25;
  }

  if (underwaterPlan === "add_more") {
    hits.push({
      code: "AP-05",
      title: "浮亏逆势摊平陷阱（与链上爆仓镜像高度重合）",
      severity: "high",
      fix: "Hyperliquid 大额爆仓样本 83.9% 存在浮亏逆势补仓。改为：首仓未脱离成本区验证逻辑前，禁止向下摊平。",
    });
    riskScore += 26;
  }

  if (raw.chasing_recent_surge) {
    hits.push({
      code: "AP-06",
      title: "FOMO 极热拥挤追高",
      severity: "medium",
      fix: "先核查当前价位到最近结构支撑的止损距离，若潜在盈亏比不足 2.5:1，放弃追高等待回调。",
    });
    riskScore += 16;
  }

  if (raw.after_recent_big_loss) {
    hits.push({
      code: "AP-07",
      title: "大亏后报复性翻本冲动",
      severity: "high",
      fix: "立即触发 24 小时强制空仓冷却纪律！先对上一笔亏损做书面复盘，今天不开新仓。",
    });
    riskScore += 30;
  }

  if (!hasHardStop || invalidationCount < 1) {
    hits.push({
      code: "AP-12",
      title: "缺少可检验的证伪退出线",
      severity: "high",
      fix: "下单前必须补齐至少 1 条客观证伪条件（具体价格或基本面破坏指标）和明确复盘日期。",
    });
    riskScore += 20;
  }

  const finalScore = Math.min(100, riskScore);
  const verdict =
    finalScore >= 65
      ? "HIGH_RISK_BLOCK"
      : finalScore >= 40
        ? "CAUTION_NEEDS_FIX"
        : "PASS_WITH_DISCIPLINE";

  return {
    ok: true,
    symbol: String(raw.symbol ?? "UNKNOWN"),
    effective_exposure_pct: effectiveExposurePct,
    risk_score_100: finalScore,
    verdict,
    liquidation_mirror_overlap:
      underwaterPlan === "add_more" || (!hasHardStop && effectiveExposurePct > 25)
        ? "HIGH"
        : hits.length >= 2
          ? "MODERATE"
          : "LOW",
    anti_patterns_hit: hits,
  };
}

readStdinJson()
  .then((input) => {
    console.log(JSON.stringify(evaluatePlanFeatures(input), null, 2));
  })
  .catch((err) => {
    console.error(JSON.stringify({ ok: false, error: String(err) }));
    process.exit(1);
  });

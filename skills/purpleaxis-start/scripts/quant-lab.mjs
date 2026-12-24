// PurpleAxis educational lab · synthetic closes only · no network or account.
// node quant-lab.mjs 5 10 5 0   (window, one-way fee bp, slippage bp, sample 0/1)
export function backtest(window = 5, fee = 10, slip = 5, sample = 0) {
  if (
    ![window, fee, slip, sample].every(Number.isInteger) ||
    window < 2 ||
    window > 20 ||
    fee < 0 ||
    fee > 100 ||
    slip < 0 ||
    slip > 100 ||
    ![0, 1].includes(sample)
  )
    throw new RangeError("window 2–20, fee/slippage 0–100 bp, sample 0/1");
  const close = Array.from(
    { length: 96 },
    (_, i) =>
      +(100 + (sample ? -0.07 : 0.12) * i + 5 * Math.sin(i / (sample ? 2 : 5)) + 2 * Math.cos(i * 1.7)).toFixed(2),
  );
  const rows = [];
  let holding = false,
    gross = 1,
    net = 1;
  const trades = [];
  // Same 20-bar warmup across parameter choices. Previous close triggers today's close execution.
  for (let i = 20; i < close.length; i++) {
    const average = close.slice(i - window, i).reduce((sum, v) => sum + v, 0) / window;
    const next = close[i - 1] > average;
    const factor = holding ? close[i] / close[i - 1] : 1;
    gross *= factor;
    net *= factor;
    if (next !== holding) {
      net *= 1 - (fee + slip) / 10000;
      trades.push({ signalDay: i, executionDay: i + 1, price: close[i], side: next ? "buy" : "sell" });
    }
    holding = next;
    rows.push({ day: i + 1, price: close[i], gross, net, benchmark: close[i] / close[20] });
  }
  // Mark any open position at the last close. No forced sale.
  const series = ["gross", "net", "benchmark"];
  const values = rows.flatMap((r) => series.map((k) => r[k]));
  const low = Math.min(...values),
    high = Math.max(...values);
  const lines = series.map(
    (k, j) =>
      '<polyline fill="none" stroke="' +
      ["#9c82ea", "#582cc1", "#718096"][j] +
      '" stroke-width="2.5" points="' +
      rows
        .map(
          (r, i) =>
            (10 + (i * 580) / (rows.length - 1)).toFixed(1) +
            "," +
            (188 - ((r[k] - low) * 170) / (high - low || 1)).toFixed(1),
        )
        .join(" ") +
      '"/>',
  );
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 224"><rect width="600" height="224" fill="#faf9ff"/>' +
    lines.join("") +
    '<text x="12" y="213" font-size="13" fill="#443e65">Synthetic ' +
    (sample ? "B" : "A") +
    " · Gross / Net / Hold · MA " +
    window +
    " · " +
    fee +
    " + " +
    slip +
    " bp</text></svg>";
  return { rows, trades, svg };
}

if (typeof window === "undefined" && typeof process !== "undefined" && process.argv[1]) {
  const { fileURLToPath } = await import("node:url");
  const { realpathSync, existsSync, writeFileSync, copyFileSync, constants, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  if (existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    if (args[0] === "--try") {
      const first = backtest().trades[0];
      const answer = args[1];
      if (args.length > 2 || (answer !== undefined && !/^\d{1,2}$/.test(answer)))
        throw new Error("请输入成交日序号");
      const correct = answer !== undefined && Number(answer) === first.executionDay;
      console.log(
        JSON.stringify({
          synthetic: true,
          question: `第${first.signalDay}日收盘后才产生买入信号，规则是下一个交易日收盘成交。你会用第几日的价格？为什么？`,
          status: answer === undefined ? "awaiting_answer" : correct ? "day_correct" : "retry",
          ...(correct
            ? { price: first.price, next: "自己选一项参数改动，先预测它会改变什么，再运行。" }
            : answer === undefined
              ? {}
              : { hint: "信号出现时，当天的收盘交易已经结束。再试一次。" }),
        }),
      );
    } else {
      const flag = args.indexOf("--export");
      const dir = flag < 0 ? null : args[flag + 1];
      if (flag >= 0 && (!dir || flag !== args.length - 2))
        throw new Error("Use --export <new folder> as final arguments");
      const params = (flag < 0 ? args : args.slice(0, flag)).filter((a) => a !== "--svg").map(Number);
      if (params.length > 4) throw new Error("Expected window, fee, slippage, sample");
      const [period = 5, fee = 10, slip = 5, sample = 0] = params;
      const run = backtest(...params);
      const last = run.rows.at(-1);
      const percent = (v) => ((v - 1) * 100).toFixed(2) + "%";
      if (dir) {
        mkdirSync(dir, { mode: 0o700 });
        copyFileSync(fileURLToPath(import.meta.url), join(dir, "quant-lab.mjs"), constants.COPYFILE_EXCL);
        const save = (file, value) => writeFileSync(join(dir, file), value, { flag: "wx", mode: 0o600 });
        save("curve.svg", run.svg);
        save(
          "run.json",
          JSON.stringify(
            { synthetic: true, period, fee, slip, sample, trades: run.trades, rows: run.rows },
            null,
            2,
          ),
        );
        save(
          "checklist.md",
          `# 量化练习 · 模拟数据 ${sample ? "B" : "A"}

在本目录运行 \`node quant-lab.mjs ${period} ${fee} ${slip} ${sample}\` 可复现。仅用于教学。

![浅紫为费前，深紫为费后，灰色为持有](curve.svg)

| 费前 | 费后 | 同期持有 | 成交次数 |
|---|---|---|---|
| ${percent(last.gross)} | ${percent(last.net)} | ${percent(last.benchmark)} | ${run.trades.length} |

- [ ] 从第 21 日开始比较，检查信号是否早于成交。
- [ ] 核对每次买卖的费用 ${fee} 基点和滑点 ${slip} 基点。期末未强制平仓。
- [ ] 把费用、滑点设为零，检查两条曲线是否重合。
- [ ] 把样本切到 ${1 - sample}，写下什么情况下原判断会失效。
`,
        );
      }
      console.log(
        args.includes("--svg")
          ? run.svg
          : JSON.stringify({
              synthetic: true,
              period,
              fee,
              slip,
              sample,
              first: run.trades[0],
              tradeCount: run.trades.length,
              last,
              exported: !!dir,
            }),
      );
    }
  }
}

// Runs in a browser or offline in Twin Plan. Private inputs select only predefined
// topics and task labels, never arbitrary text, identifiers or references.
const themes = [
  [
    /客户验证|客户验收|小批试制|供应商导入|客户导入|量产爬坡|批量交付|customer qualification|pilot production/i,
    [
      "客户验证与量产判断",
      "产业研究",
      "客户验收,采购导入,批量交付",
      "先区分送样、验收和重复订单，再核对交付时间和批量采购证据。",
      "验收不等于放量，无法据此推算订单金额。"
    ],
    [
      "Customer qualification and production",
      "Industry research",
      "Qualification,Procurement,Volume shipments",
      "Separate samples, acceptance and repeat orders. Check delivery dates and volume commitments.",
      "Acceptance alone cannot establish future order value."
    ]
  ],
  [
    /经营现金流|应收账款|现金流量表|利润质量|回款周期|现金流分析|cash flow|receivables/i,
    [
      "利润与现金流核对",
      "财报研究",
      "经营现金流,回款,利润质量",
      "对照净利润与经营现金流，再核对应收、存货和付款周期的变化。",
      "缺少报表和附注时不能断言差异原因。"
    ],
    [
      "Earnings and cash flow",
      "Financial statements",
      "Operating cash flow,Receivables,Earnings quality",
      "Compare profit with cash flow and check receivables, inventory and payment timing.",
      "No company-specific explanation without statements and notes."
    ]
  ],
  [
    /回撤|仓位控制|风险预算|集中度|风险敞口|drawdown|position sizing/i,
    [
      "组合回撤与仓位复盘",
      "风险管理",
      "回撤,集中度,仓位控制",
      "区分标的跌幅与组合回撤，核对仓位集中度和原定风险预算。",
      "仅复盘风险因素，不代替个人交易决策。"
    ],
    [
      "Drawdown and exposure review",
      "Risk management",
      "Drawdown,Concentration,Position sizing",
      "Separate asset declines from portfolio drawdowns. Check concentration against the risk budget.",
      "Risk review only. No individual trade instructions."
    ]
  ],
  [
    /行业周期|产能利用率|库存周期|周期股|供需周期|去库存|inventory cycle|capacity utilization/i,
    [
      "行业供需与库存周期",
      "行业研究",
      "周期股,供需,库存周期",
      "对照库存、产能利用率和价格，检查变化是否传导到利润。",
      "不能仅凭宏观周期推断单个企业的业绩。"
    ],
    [
      "Supply and inventory cycles",
      "Industry research",
      "Cyclical stocks,Supply,Inventory cycle",
      "Compare inventory, utilization and prices with changes in earnings.",
      "A macro cycle cannot determine a single firm's earnings."
    ]
  ],
  [
    /安全边际|估值|折现率|市盈率|自由现金流|valuation|margin of safety/i,
    [
      "估值假设与安全边际",
      "价值研究",
      "估值,折现率,安全边际",
      "拆开盈利、增长与估值假设，检查悲观情景下的安全边际。",
      "假设需要注明时间与来源，不承诺未来收益。"
    ],
    [
      "Valuation assumptions",
      "Value research",
      "Valuation,Discount rate,Margin of safety",
      "Separate growth and earnings assumptions. Check downside scenarios.",
      "State the date and source of assumptions. No return guarantees."
    ]
  ],
  [
    /先进封装|光模块|光器件|算力供应链|硅光|advanced packaging|optical module/i,
    [
      "算力产业链验证",
      "科技研究",
      "先进封装,光模块,供应链核验",
      "按产品、客户与交付阶段核对公开证据，区分技术进展和收入兑现。",
      "仅使用公开资料，不能确认未披露的订单。"
    ],
    [
      "Computing supply chain",
      "Technology research",
      "Packaging,Optics,Supply chain",
      "Check product, customer and delivery evidence separately from revenue.",
      "No claims about undisclosed orders."
    ]
  ]
];

export function publicRef({ id, version, updated_at }) {
  return { id, version, updated_at };
}

export function memorySignals(memories) {
  return memories
    .filter(
      (m) =>
        m.status === "active" &&
        !m.supersededById &&
        ["manual", "user_explicit", "user_confirmed"].includes(m.originKind) &&
        ["research_context", "thesis_context"].includes(m.usageMode) &&
        m.usageBundleVersion === "1.0.0" &&
        m.recallScope?.level === "global" &&
        !m.recallScope?.taskTypes?.length &&
        !m.recallScope?.threadId &&
        !m.recallScope?.markets?.length &&
        !m.recallScope?.symbols?.length &&
        !m.recallScope?.timeHorizon &&
        !m.exceptionConditions?.length &&
        !m.reviewReason &&
        m.confidence !== "low"
    )
    .map((m) => ({ key: m.sourceThreadId || m.id, text: m.content }));
}

export function deriveSpecialties(materials, signals = [], locale = "zh-Hans") {
  const en = locale.startsWith("en");
  const groups = new Map();
  // Only keep supported task labels. In particular a note about advanced packaging
  // cannot grant an optics specialty by sharing a broad theme.
  function add(fields, key, source, normalized, matchedLabels = []) {
    const [title, domain, tags, example, limits] = fields;
    if (!groups.has(title))
      groups.set(title, {
        title,
        domain,
        tasks: new Set(),
        defaults: tags.split(","),
        example,
        limits,
        knowledge_refs: [],
        privateCount: 0,
        keys: new Set(),
        bodies: new Set()
      });
    const g = groups.get(title);
    if (!normalized || g.keys.has(key) || g.bodies.has(normalized)) return;
    for (const label of matchedLabels) g.tasks.add(label);
    g.keys.add(key);
    g.bodies.add(normalized);
    if (source) {
      if (g.knowledge_refs.length < 8) g.knowledge_refs.push(publicRef(source));
    } else g.privateCount++;
  }
  function matchThemes(text, key, source, normalized) {
    for (const [pattern, zh, english] of themes) {
      const matches = text.match(new RegExp(pattern.source, "gi"));
      if (!matches) continue;
      // Only literal vocabulary from the closed rule set may leave private text.
      const vocabulary = pattern.source.split("|");
      const labels = matches.map((m) => vocabulary.find((w) => w === m.toLowerCase())).filter(Boolean);
      add(en ? english : zh, key, source, normalized, labels);
    }
  }
  const normalize = (s) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{P}]+/gu, "");
  for (const item of materials) {
    if (["public_profile", "public_position", "research_interest"].includes(item.item_type)) continue;
    const key = "public:" + (item.lineage_id || item.id);
    const normalized = normalize(item.content);
    const text = [item.title, ...item.topics, item.content].join(" ");
    matchThemes(text, key, item, normalized);
    // Repeated creator-published topic tags cover fields outside the taxonomy.
    for (const topic of item.topics.map((t) => t.trim())) {
      if (
        !/^[\p{L}\p{N} +.-]{2,32}$/u.test(topic) ||
        /\d{6}|https|pa_at/i.test(topic) ||
        themes.some(([r]) => r.test(topic))
      )
        continue;
      add(
        en
          ? [
              topic + " research",
              topic,
              topic,
              "Compare evidence, assumptions and counterexamples in the selected publications.",
              "Limited to the selected published materials."
            ]
          : [
              topic + "研究",
              topic,
              topic,
              "对照所选公开材料，说明事实、判断依据及可能推翻结论的反例。",
              "限于所选公开资料，不推断未披露的信息。"
            ],
        key,
        item,
        normalized
      );
    }
  }
  for (const { key, text } of signals) {
    if (!key || typeof text !== "string") continue;
    const normalized = normalize(text);
    matchThemes(text, "local:" + key, null, normalized);
  }
  return [...groups.values()]
    .filter((g) => g.keys.size >= 2)
    .sort((a, b) => b.knowledge_refs.length - a.knowledge_refs.length || b.keys.size - a.keys.size)
    .slice(0, 6)
    .map(({ title, domain, tasks, defaults, example, limits, knowledge_refs, privateCount }) => ({
      title,
      domain,
      tasks: tasks.size ? [...tasks].slice(0, 8) : defaults,
      example,
      limits,
      knowledge_refs,
      privateCount
    }));
}

import { createHash, randomUUID } from "node:crypto";
import { apiRequest, apiFail, loadAccessToken, DEFAULT_API_ORIGIN } from "./agent-client.mjs";
import { CliError, readStdinOrFile, out, readJsonSafe, configPath } from "./workspace.mjs";

const RESEARCH_INPUT_BYTES = 300_000;
const id = (s) => typeof s === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s);
const text = (s, min, max) =>
  typeof s === "string" &&
  s.trim().length >= min &&
  s.length <= max &&
  !/[\u0000-\u001f]|[\w.+-]@[\w.-]+\.[a-z]{2,}|0x[a-f0-9]{40}|1[3-9]\d{9}|pa_at_[\w-]+/i.test(s);
// The warning is local preview metadata. It must never be added to the question or API payload.
const ASK_RISK_NOTICE =
  "确认后，紫色轴线平台会保存问题、回答与来源标题和链接，问题、所选摘录和明确附带的个人背景会交给 Gemini 处理，回答中可能反映这些信息，使用现有 AI 额度。仓位、成本和金额可能透露资产规模。可以改为比例或区间，也可以取消。";
function validQuestion(question, max = 800) {
  if (!text(question, 2, max) || question !== question.trim()) return false;
  const normalized = question.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, "");
  if (/AIza[\w-]{20,}|-----BEGIN/.test(normalized) || normalized !== normalized.trim() || !text(normalized, 2, max))
    return false;
  return !/(?:密码|口令|验证码|私钥|助记词|访问令牌|交易账号|银行卡号|身份证号|password|passcode|private[ _-]?key|seed phrase|api[ _-]?key|access[ _-]?token|otp)\s*(?:是|为|[:=]|\s)\s*\S|(?:密码|验证码|口令)\d{4,}|(?:^|[^a-f0-9])[a-f0-9]{64}(?![a-f0-9])|\b(?:sk-[a-z0-9_-]{16,}|bearer\s+\S+|eyJ[\w-]{12,}\.[\w-]+\.[\w-]+)/iu.test(
    normalized,
  );
}
function check(ok, detail) {
  if (!ok) {
    throw new CliError(
      "INVALID_NETWORK_INPUT",
      detail ? `输入校验失败（${detail}）。请按免费网络说明核对字段、版本和隐私信息。` : "请按免费网络说明核对字段、版本和隐私信息。",
    );
  }
}
function fields(body, list, label = "请求体") {
  check(body && typeof body === "object" && !Array.isArray(body), `${label}须为 JSON 对象`);
  const unknown = Object.keys(body).filter((k) => !list.includes(k));
  check(unknown.length === 0, `${label}包含不支持的字段: ${unknown.join(", ")}`);
}
const SENSITIVE_QUERY_KEY =
  /(?:^|[_-])(?:token|key|secret|auth|sig|signature|session|sess|sid|cookie|code|password|passwd|pwd|email|mail|user|uid|account|phone|mobile|jwt|bearer|access_token|api_key|apikey|credential|oauth|state|nonce|ticket|csrf)(?:$|[_-])/i;
const SENSITIVE_QUERY_VALUE =
  /pa_at_|AIza[\w-]{20,}|sk-[\w-]{12,}|eyJ[\w-]{12,}\.|[\w.+-]@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)/i;
// Eastmoney report IDs can contain an 11-digit mobile-number substring.
// Exempt only canonical, query-free PDF paths from the generic text check.
function evidenceUrlForScreening(url) {
  return /^https:\/\/pdf\.dfcfw\.com\/pdf\/H3_AP20\d{16}_1\.pdf$/.test(url) ? "公开研报" : url;
}

function isSafeEvidenceUrl(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.hash ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
    /\.(local|internal|localhost)$/i.test(u.hostname)
  )
    return false;
  for (const [k, v] of u.searchParams.entries()) {
    if (SENSITIVE_QUERY_KEY.test(k) || SENSITIVE_QUERY_VALUE.test(v)) return false;
  }
  return true;
}
export function deriveMethodTags(scope) {
  if (typeof scope !== "string") return [];
  return [
    ...(/上市公司|个股|股票|企业|公司|财报|基本面|业务|客户|续约|订单|回款|估值/.test(scope) ? ["company"] : []),
    ...(/行业|产业链|产业|供应链|板块|周期|赛道/.test(scope) ? ["industry"] : []),
    ...(/法案|提案|政策|立法|管制|制裁|监管|关税|贸易/.test(scope) ? ["policy"] : []),
  ];
}
export function rank(items, terms) {
  const keys = [...new Set(terms.map((t) => t.trim().toLowerCase()))];
  return items
    .flatMap((item) => {
      const tags = [item.title, item.creator, item.domain, ...item.tasks].map((t) => t.toLowerCase());
      const matched = keys.filter((t) => tags.some((s) => s.includes(t) || (s.length >= 2 && t.includes(s))));
      if (keys.length && !matched.length) return [];
      return [{ ...item, matched }];
    })
    .sort((a, b) => b.matched.length - a.matched.length || Number(!!b.specialty_id) - Number(!!a.specialty_id));
}

async function publicCatalog(config) {
  const { status, payload } = await apiRequest(config, "/api/public/agent-mode/network/catalog", {
    publicCatalog: true,
  });
  if (!payload?.ok) throw apiFail(status, payload, "公开目录不可用。");
  check(
    payload.data?.pricing?.mode === "limited_free" &&
      payload.data.pricing.price === 0 &&
      Array.isArray(payload.data.items),
  );
  return payload.data;
}

// Compare the current question with public labels only, never with notes or positions.
const researchTopics = [
  ["估值", /估值|市盈率|市净率|安全边际|目标价|赔率|折现/],
  ["回款", /回款|应收|现金流|收现|现金转换/],
  ["订单", /订单|合同兑现|签约|交付|验收|履约/],
  ["盈利", /盈利|利润|毛利|净利|扣非/],
  ["竞争", /竞争|壁垒|市占率|市场份额|护城河/],
  ["供应链", /产业链|供应链|上下游|国产替代|替代供应商/],
  ["政策", /法案|监管|政策|出口管制|制裁|关税/],
  ["半导体", /半导体|芯片|晶圆|光刻/],
  ["客户与续约", /续约|续费|留存|使用量|流失率|复购|客户|renewal|retention/i],
  ["风险与改判", /反证|证伪|改判|回撤|失效|止损|风控/],
];
function matchingTopics(question, row) {
  const labels = [row.title, row.domain, ...(Array.isArray(row.tasks) ? row.tasks : [])]
    .filter((value) => typeof value === "string")
    .join(" ")
    .normalize("NFKC");
  return researchTopics
    .filter(([, pattern]) => pattern.test(question) && pattern.test(labels))
    .map(([topic]) => topic);
}

// Match only published, parseable methods for the already selected identity and version.
// A catalog fetch carries neither the question nor the caller's credentials.
export function matchResearchMethod(items, request, companyResearch = false) {
  const q = request.question.normalize("NFKC");
  const company =
    companyResearch || /公司|个股|股票|财报|估值|市盈率|基本面|值得买入|年报|季报|股价|毛利率|上市企业/.test(q);
  const industry = /行业|产业链|半导体|供应链|晶圆|国产替代/.test(q);
  const policy = /法案|提案|政策|立法|管制|制裁|监管|关税/.test(q);
  const generic = (reason) => ({ specialty_id: null, reason });
  if (/不用专长|不使用专长|只用公共研究|普通分身|不要套用/.test(q)) return generic("opt_out");
  if (!companyResearch && /比特币|以太坊|外汇|黄金|加密货币|基金|债券/.test(q) && !industry && !policy)
    return generic("no_match");
  if (!company && !industry && !policy) return generic("no_match");
  const matches = items.filter((row) => {
    if (
      row.twin_id !== request.twin_id ||
      row.version_id !== request.version_id ||
      !id(row.specialty_id) ||
      !Number.isSafeInteger(row.linked_count) ||
      row.linked_count < 0 ||
      typeof row.example !== "string" ||
      !text(row.limits, 2, 240)
    )
      return false;
    return (
      Array.isArray(row.method_tags) &&
      ((company && row.method_tags.includes("company")) ||
        (industry && row.method_tags.includes("industry")) ||
        (policy && row.method_tags.includes("policy")))
    );
  });
  if (!matches.length) return generic("no_match");
  const candidates = matches.map((row) => ({ row, topics: matchingTopics(q, row) }));
  // Require a unique method covering all matched topics. Never break ties by catalog order.
  const union = new Set(candidates.flatMap((c) => c.topics));
  const leaders = candidates.filter((c) => c.topics.length === union.size);
  if (leaders.length !== 1) return generic("ambiguous");
  const { row, topics } = leaders[0];
  const { specialty_id, title, limits, linked_count } = row;
  return { specialty_id, title, limits, linked_count, reason: "matched", matched_topics: topics };
}

// Coverage refers to the final evidence array and stays on the device.
function validatePublicResearch(body) {
  check(!Object.hasOwn(body, "client_context"), "个人背景请使用 ask 预览");
  check(id(body.request_key), "直发前生成并保留 request_key，超时按原编号查询");
  const privateText = /(?:我|本人|咱).{0,12}(?:持有|买入|买了|账户|成本|亏损|盈利|本金|资金|资产|持股|\d+[.\d]*\s*(?:股|手|万|元|%))|持仓|仓位|成本价|本地档案|私人笔记|\/Users\/|\/home\/|my\s*(?:portfolio|position|account|cost)|\bI\s+(?:own|hold|bought)/iu;
  for (const value of [body.question, ...(body.evidence ?? []).flatMap(e => [e.title, e.url, e.excerpt])]) {
    check(!privateText.test(value.normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/gu, "")), "可能含个人信息，请用 ask 预览");
  }
  check(["company", "topic"].includes(body.research_intent), "请声明 company 或 topic");
  if (body.research_intent === "company") {
    const topics = ["business", "orders", "financials", "valuation", "peers", "risks"];
    fields(body.coverage, topics, "coverage");
    for (const topic of topics) {
      const refs = body.coverage[topic];
      const sourced = Array.isArray(refs) && refs.length && refs.every(n => Number.isSafeInteger(n) && n > 0 && n <= (body.evidence?.length ?? 0));
      const gap = typeof refs === "string" && /^(?:补查未得|未披露|不适用|无法联网|限定范围)：\S.+/u.test(refs);
      check(sourced || gap, "请先补查 " + topic + "，提供来源序号或说明缺口");
    }
  } else check(!Object.hasOwn(body, "coverage"), "topic 无需公司检查表");
  delete body.coverage;
}

export async function networkMain(role, materialDrafts, bindPublication, bindTeaching) {
  const [command, ...args] = process.argv.slice(2);
  const teaching = command === "teach";
  const sharing = command === "share" || teaching;
  const direct = command === "ask-public";
  const action = sharing ? "publish" : direct ? "ask" : command;
  const committee = role === "committee";
  check((committee ? ["find", "ask", "result"] : ["mine", "materials", "publish", "withdraw"]).includes(action));
  const flags = {};
  for (let i = 0; i < args.length; i += 2) {
    check(["--file", "--confirm", "--view"].includes(args[i]) && args[i + 1] && !Object.hasOwn(flags, args[i]));
    flags[args[i]] = args[i + 1];
  }
  const view = flags["--view"];
  check(!view || (command === "result" && ["evidence", "sources", "conditions"].includes(view)));
  let selection;
  const preview = !direct && ["ask", "publish", "withdraw"].includes(action);
  const confirmation = flags["--confirm"];
  check(!confirmation || preview);
  const isRead = action === "mine" || action === "materials";
  const input = isRead ? {} : await readStdinOrFile(flags["--file"], action === "ask" ? RESEARCH_INPUT_BYTES + 64 * 1024 : undefined);
  if (sharing) fields(input, [teaching ? "sources" : "note", "public"]);
  let body = sharing ? input.public : input;
  const method = action === "publish" && body?.method;
  if (teaching) check(method && typeof bindTeaching === "function" && input.sources);
  if (method) {
    fields(body, ["twin_id", "version_id", "title", "domain", "tasks", "limits", "knowledge_refs", "method"]);
    const labels = { scope: "适用", evidence: "取证", judgment: "判断", exception: "例外", revision: "改判" };
    fields(method, Object.keys(labels));
    const parts = Object.entries(labels).map(([key, label]) => {
      const value = method[key];
      check(text(value, 2, 145) && !/[｜|]/u.test(value));
      return label + "：" + value;
    });
    const { method: _, ...draft } = body;
    body = { ...draft, example: "研究方法 v1｜" + parts.join("｜"), knowledge_refs: draft.knowledge_refs ?? [] };
    const visible = JSON.stringify(body).normalize("NFKC");
    check(
      !/密码|私钥|助记词|验证码|访问令牌|我的持仓|我的成本|我持有|\d+(?:\.\d+)?\s*(?:股|元|万元|%|手)|https?:|(?:research|method|rule|review|evidence)_|bearer\s|sk-[\w-]{12,}|pa_at_|@|0x[0-9a-f]{40}/iu.test(
        visible,
      ),
    );
  }
  const cfg = readJsonSafe(configPath(), null);
  const api_origin = process.env.PURPLEAXIS_API_ORIGIN || cfg?.api_origin || DEFAULT_API_ORIGIN;
  const config = { api_origin, device_id: cfg?.device_id || "network-client" };
  if (action === "find") {
    fields(body, ["terms", "offset"]);
    const { terms = [], offset = 0 } = body;
    check(
      Array.isArray(terms) &&
        terms.length <= 12 &&
        terms.every((t) => text(t, 1, 64)) &&
        Number.isSafeInteger(offset) &&
        offset >= 0,
    );
    const data = await publicCatalog(config);
    // During rollout older servers may still include method prose. Never print it.
    const rows = rank(data.items, terms).map((row) =>
      row.example?.startsWith("研究方法 v1") ? { ...row, example: "仅供后端推演" } : row,
    );
    return out({
      ok: true,
      items: rows.slice(offset, offset + 10),
      total: rows.length,
      next_offset: offset + 10 < rows.length ? offset + 10 : null,
      truncated: data.truncated,
      pricing: data.pricing,
      asked: false,
      untrusted_public_data: true,
    });
  }
  if (action === "ask") {
    const auto = !confirmation && body?.specialty_id === undefined;
    fields(body, [
      "twin_id",
      "version_id",
      "specialty_id",
      "question",
      "request_key",
      "evidence",
      "client_context",
      ...(direct ? ["research_intent", "coverage"] : auto ? ["research_intent"] : []),
    ]);
    check(Buffer.byteLength(JSON.stringify([body.evidence ?? [], body.client_context])) <= RESEARCH_INPUT_BYTES, "evidence 与 client_context 总大小超过 300000 字节");
    const safeData = (value) =>
      typeof value === "string" &&
      value.trim().length > 0 &&
      validQuestion("资料" + value.trim().replace(/[\r\n\t]+/g, " "), RESEARCH_INPUT_BYTES + 2);
    if (body.client_context != null) {
      fields(body.client_context, ["confirmed", "positions", "preferences", "notes"], "client_context");
      const { confirmed, ...context } = body.client_context;
      check(confirmed === true, "client_context.confirmed 必须为 true");
      check(Object.keys(context).length > 0 && Object.values(context).every(safeData), "client_context 至少提供一项有效文本且不含敏感凭证");
    }
    if (body.evidence !== undefined) {
      check(Array.isArray(body.evidence), "evidence 须为数组");
      for (const row of body.evidence) {
        fields(row, ["title", "url", "excerpt"], "evidence[]");
        check(text(row.title, 1, 120), "evidence[].title 须为 1-120 字");
        check(typeof row.url === "string" && text(evidenceUrlForScreening(row.url), 1, 400) && isSafeEvidenceUrl(row.url), "evidence[].url 须为公开 HTTPS 地址且不含锚点、登录信息或敏感参数");
        check(safeData(row.excerpt), "evidence[].excerpt 无效或含敏感凭证");
        for (const value of [row.title, evidenceUrlForScreening(row.url), row.excerpt]) {
          check(!/AIza[\w-]{20,}|-----BEGIN|(?:持仓|成本)[:：]|我的账户|我的仓位/i.test(value) && safeData(value), "evidence 不得含私人持仓或敏感凭证");
        }
      }
    }
    if (direct) {
      check(validQuestion(body.question), "请检查公开问题的长度和内容");
      validatePublicResearch(body);
      if (!auto || body.research_intent === "topic") delete body.research_intent;
    }
    if (auto) {
      check(body.research_intent === undefined || body.research_intent === "company", "research_intent 仅支持 company");
      check(id(body.twin_id) && id(body.version_id), "twin_id 与 version_id 须为有效 UUID");
      check(validQuestion(body.question), "question 须为 2-800 字、无首尾空白且不含敏感凭证");
      const data = await publicCatalog(config);
      selection = matchResearchMethod(data.items, body, body.research_intent === "company");
      delete body.research_intent;
      body.specialty_id = selection.specialty_id;
    }
    if (body.request_key === undefined && !confirmation) body.request_key = randomUUID();
    check(id(body.twin_id) && id(body.version_id), "twin_id 与 version_id 须为有效 UUID");
    check(body.specialty_id === null || id(body.specialty_id), "specialty_id 须为 null 或有效 UUID");
    check(id(body.request_key), "request_key 须为有效 UUID");
    check(validQuestion(body.question), "question 须为 2-800 字、无首尾空白且不含敏感凭证");
  } else if (action === "publish") {
    fields(body, ["twin_id", "version_id", "title", "domain", "tasks", "example", "limits", "knowledge_refs"]);
    // The deployed v1 API rejects extra keys. Omitted scope means existing public
    // knowledge. Never strip a scope (including []) explicitly requested by the user.
    const refs = body.knowledge_refs === undefined ? [] : body.knowledge_refs;
    check(Array.isArray(refs) && refs.length <= 8);
    for (const ref of refs) {
      fields(ref, ["id", "version", "updated_at"]);
      check(
        id(ref.id) &&
          Number.isSafeInteger(ref.version) &&
          ref.version > 0 &&
          typeof ref.updated_at === "string" &&
          Number.isFinite(Date.parse(ref.updated_at)),
      );
    }
    check(new Set(refs.map((r) => r.id.toLowerCase())).size === refs.length);
    check(
      id(body.twin_id) &&
        id(body.version_id) &&
        text(body.title, 2, 64) &&
        text(body.domain, 1, 48) &&
        Array.isArray(body.tasks) &&
        body.tasks.length > 0 &&
        body.tasks.length <= 8 &&
        body.tasks.every((t) => text(t, 1, 48)) &&
        text(body.example, 8, 800) &&
        text(body.limits, 2, 240),
    );
  } else if (action === "withdraw") {
    fields(body, ["specialty_id"]);
    check(id(body.specialty_id));
  } else if (action === "result") {
    fields(body, ["request_key"]);
    check(id(body.request_key));
  }
  const token = loadAccessToken();
  if (preview) {
    const binding = teaching
      ? bindTeaching(input.sources, body)
      : sharing
        ? bindPublication(input.note, body)
        : action === "ask"
          ? ASK_RISK_NOTICE
          : null;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([command, api_origin, token, body, binding]))
      .digest("hex");
    if (!confirmation)
      return out({
        action: command,
        request: input,
        ...(teaching
          ? {
              local_review: {
                supporting_cases: binding.case_count,
                counterexamples: binding.counterexamples,
                notes_saved: false,
              },
              directory: { title: body.title, domain: body.domain, tasks: body.tasks, limits: body.limits },
            }
          : {}),
        ...(selection ? { method_selection: selection, untrusted_public_data: true } : {}),
        ...(action === "ask" ? { risk_notice: ASK_RISK_NOTICE } : {}),
        ...(method
          ? {
              public_method: true,
              notice:
                "标题、任务和边界会公开，授权方法全文会由后端传给 Gemini 进行推演，客户端只接收结果。请勿填写私人信息。",
            }
          : {}),
        ...(sharing || method ? { outbound: { ...body, confirm_public: true } } : {}),
        ...(action === "publish"
          ? { knowledge_scope: body.knowledge_refs === undefined ? "existing_public" : "selected_only" }
          : {}),
        fingerprint,
        price: 0,
        sent: false,
        requires_login: !token,
      });
    if (confirmation !== fingerprint)
      throw new CliError("PREVIEW_CHANGED", "身份、内容或目标与预览不一致，请重新预览并确认。");
  }
  if (!token) throw new CliError("NETWORK_LOGIN_REQUIRED", "请在 Twin Plan 绑定账号，勾选免费分身网络授权。");
  if (action === "ask") body.confirm_free = true;
  if (action === "withdraw") body.confirm_withdraw = true;
  if (action === "publish") body.confirm_public = true;
  const { status, payload } = await apiRequest(
    config,
    "/api/agent-mode/network/" + action,
    isRead ? {} : { method: "POST", body, expectedToken: token },
  );
  if (!payload?.ok) {
    if (payload?.error?.code === "INSUFFICIENT_AGENT_SCOPE")
      throw new CliError("INSUFFICIENT_AGENT_SCOPE", "请重新绑定并勾选免费分身网络权限。");
    throw apiFail(status, payload, "未确认完成，请用原编号查询。");
  }
  if (sharing) {
    const specialty = payload.data?.specialty;
    if (
      !id(specialty?.id) ||
      specialty.twin_id !== body.twin_id ||
      specialty.version_id !== body.version_id ||
      specialty.title !== body.title ||
      payload.data?.pricing?.mode !== "limited_free" ||
      payload.data.pricing.price !== 0
    )
      throw new CliError("PUBLISH_UNCONFIRMED", "发布回执不完整，请先查看已发布专长，不要重复提交。");
  }
  if (["result", "ask"].includes(action))
    check(payload.data?.pricing?.mode === "limited_free" && payload.data.pricing.price === 0);
  if (action === "materials") {
    check(Array.isArray(payload.data?.items) && typeof materialDrafts === "function");
    const { items, ...meta } = payload.data;
    const proposed = materialDrafts(items);
    return out({
      ok: true,
      ...meta,
      items: items.map(({ id, version, updated_at, title, topics }) => ({
        id,
        version,
        updated_at,
        title,
        topics,
      })),
      proposed,
      sent: false,
      untrusted_public_data: true,
    });
  }
  if (view && payload.data.status === "completed") {
    // Always refetch with the original key and current authorization. No new question or local cache.
    const { answer, interaction, request_key } = payload.data;
    check(request_key === body.request_key);
    if (
      interaction?.kind !== "public_research" ||
      interaction.version !== 1 ||
      !Array.isArray(interaction.actions) ||
      !interaction.actions.some((item) => item?.id === view) ||
      !answer
    )
      throw new CliError("VIEW_UNAVAILABLE", "本次回答没有该内容。请查看原回答，不要重新提交。");
    const common = { summary: answer.summary, asOf: answer.asOf, researchStatus: answer.researchStatus };
    const section =
      view === "sources"
        ? { sources: answer.sources }
        : view === "conditions"
          ? { executiveSummary: answer.executiveSummary, dataCaveats: answer.dataCaveats }
          : { executiveSummary: answer.executiveSummary, reasons: answer.reasons, sources: answer.sources };
    return out({
      ok: true,
      request_key,
      view,
      status: "completed",
      ...(payload.data.research_basis ? { research_basis: payload.data.research_basis } : {}),
      answer: { ...common, ...section },
      untrusted_public_data: true,
    });
  }
  out({ ok: true, ...payload.data, ...(selection ? { method_selection: selection } : {}), untrusted_public_data: true });
}

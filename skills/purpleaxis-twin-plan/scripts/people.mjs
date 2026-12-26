#!/usr/bin/env node
// Separate credential. Never open the learning archive, normal Agent token or journal.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync, unlinkSync } from "node:fs";
import { CliError, credentialsDir, out, readJsonSafe, readStdinOrFile, runMain } from "./workspace.mjs";
import { writeJsonAtomic } from "./atomic-file.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const sha256Hex = /^[0-9a-f]{64}$/;
const modes = ["peer", "ask", "paid", "partner"];
const stages = ["", "beginner", "intermediate", "advanced"];
const check = (ok, why = "请核对操作名称、参数和输入字段。") => {
  if (!ok) throw new CliError("PEOPLE_INVALID", why);
};
const errors = {
  INTRO_OFFLINE: "真人介绍尚不可用，请稍后重试。",
  INTRO_WAITING: "双方尚未完成有效授权，或邮箱已变更。请本人重新确认。",
  INTRO_CHANGED: "内容或状态已变化，请重新读取后核对。暂停的需求仅在本人明确要求时恢复公开。",
  INTRO_VERIFY: "请先验证账号邮箱。",
  INTRO_DUPLICATE: "已有进行中的申请，或仍在婉拒冷却期。",
  INTRO_LIMIT: "已达名片、作品、公开需求或当日申请上限。",
  INTRO_INVALID: "请检查内容，去掉联系方式、外链和报价。",
  INTRO_UNAVAILABLE: "该对象不可用或无权访问。",
  INVALID_AGENT_TOKEN: "真人介绍登录已失效，请重新连接。",
  INSUFFICIENT_AGENT_SCOPE: "需要独立的真人介绍授权。",
};
function fields(input, keys) {
  check(
    input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      Object.keys(input).every((k) => keys.includes(k)),
  );
}
function text(value, min, max) {
  check(typeof value === "string");
  const v = value.normalize("NFKC").trim();
  check(
    v.length >= min &&
      v.length <= max &&
      !/[\p{Cc}\p{Cf}@￥¥$€]|https?:|www\.|\b[\w-]+\.[a-z]{2,}\b|(?:\d[ .-]*){7}|微信|电邮|邮箱|电话|加微|wechat|weixin|telegram|0x[a-f0-9]{40}|(?:vx|tg|qq)\s*[:=]|\d\s*(?:元|块|美元|rmb|usd)|报价|收费标准|每次\s*\d+|(?:usd|rmb|cny)\s*\d+/iu.test(
        v,
      ),
    errors.INTRO_INVALID,
  );
  return v;
}
function tags(values = []) {
  check(Array.isArray(values) && values.length <= 5);
  return [...new Set(values.map((v) => text(v, 1, 16)))];
}
function topic(value) {
  check(typeof value === "string" && /^[a-z0-9][a-z0-9_-]{1,31}$/.test(value));
  return value;
}
function creationKey(input) {
  if (input.version !== 0) {
    check(input.key === undefined && !!input.id);
    return {};
  }
  check(input.id === undefined);
  const key = input.key ?? randomUUID();
  check(typeof key === "string" && uuid.test(key));
  return { key };
}
const taskWarnings = {
  "task-invite": "仅向这位已接受联系的伙伴发送分工和完成标准。邀请七天有效，无需交换邮箱。",
  "task-accept": "接受分工，开始共同研究。没有公开或邮箱授权。",
  "task-decline": "婉拒这次任务，保留原有联系。",
  "task-exit": "关闭未完成的共同任务，保留原有联系。",
  "task-submit": "双方可见。提交或更正会清空上一版确认和所有相关公开授权。",
  "task-confirm": "确认这一版成果和双方贡献。两人均确认后完成，仍不公开。",
  "task-return": "把修改意见交给对方，清空已有确认。重新提交后双方再核对。",
  "task-erase": "删除双方共享的任务、成果和贡献展示，无法恢复。不会删除个人复盘。",
  "task-report": "提交举报并撤下相关展示。只提交举报类别，不附私人正文。",
  "honor-offer": "同意在指定位置展示这句贡献，仍需合作方确认。每个位置单独授权。",
  "honor-approve": "同意对方在指定位置公开这句贡献。不会公开你的身份或共同研究正文。",
  "honor-revoke": "撤回这一处展示及双方授权。恢复须重新申请。",
};
function taskPayload(command, input) {
  const id = (value) => {
    check(typeof value === "string" && uuid.test(value));
    return value;
  };
  function shared(value, max, min = 2) {
    const v = text(value, min, max);
    check(!/身份证|助记词|私钥|验证码|我的持仓|我的仓位|客户名单|账号密码|收益保证|保证收益/u.test(v));
    return v;
  }
  function work(value) {
    if (value === null) return null;
    fields(value, ["kind", "fact", "basis"]);
    check(["method", "evidence", "correction", "counterexample", "adoption", "reproduction"].includes(value.kind));
    if (["adoption", "reproduction"].includes(value.kind)) check(value.basis);
    return { kind: value.kind, fact: shared(value.fact, 160),
      ...(value.basis !== undefined ? { basis: shared(value.basis, 160) } : {}) };
  }
  const key = id(input.key ?? randomUUID());
  if (command === "task-invite") {
    fields(input, ["key", "intro_id", "brief"]);
    const b = input.brief;
    fields(b, ["question", "initiator", "partner", "deliverable"]);
    return { key, intro_id: id(input.intro_id), brief: {
      question: shared(b.question, 200, 4), initiator: shared(b.initiator, 100),
      partner: shared(b.partner, 100), deliverable: shared(b.deliverable, 140),
    } };
  }
  check(Number.isSafeInteger(input.version) && input.version > 0 && input.version < 2147483647);
  const data = { key, id: id(input.id), version: input.version };
  if (command === "task-submit") {
    const r = input.result;
    fields(r, ["outcome", "disagreement", "initiator", "partner"]);
    data.result = { outcome: shared(r.outcome, 360, 4),
      ...(r.disagreement !== undefined ? { disagreement: shared(r.disagreement, 180) } : {}),
      initiator: work(r.initiator), partner: work(r.partner) };
  } else if (command === "task-return") {
    data.reason = shared(input.reason, 160);
  } else if (command === "task-report") {
    check(["spam", "privacy", "impersonation", "harassment", "misleading", "other"].includes(input.reason));
    data.reason = input.reason;
  } else if (command === "honor-offer") {
    check(["card", "case", "twin"].includes(input.placement));
    data.placement = input.placement;
    data.target_id = id(input.target_id);
    data.target_label = shared(input.target_label, 80, 1);
    data.sentence = shared(input.sentence, 100, 4);
  } else if (command === "honor-approve" || command === "honor-revoke") {
    data.grant_id = id(input.grant_id);
  }
  fields(input, Object.keys(data));
  return data;
}
function prepare(command, input) {
  if (command === "tasks") {
    fields(input, ["cursor", "id"]);
    if (input.id !== undefined) {
      check(typeof input.id === "string" && uuid.test(input.id) && !input.cursor);
      return ["GET", "tasks?id=" + input.id];
    }
    return ["GET", "tasks?cursor=" + (input.cursor ?? 0)];
  }
  if (Object.hasOwn(taskWarnings, command)) {
    return ["POST", "tasks", { action: command, ...taskPayload(command, input) }];
  }
  if (command === "find") {
    fields(input, ["topic", "mode", "tags", "stage", "cursor"]);
    check(modes.includes(input.mode) && stages.includes(input.stage ?? ""));
    return [
      "POST",
      "candidates/search",
      {
        topic: topic(input.topic),
        mode: input.mode,
        stage: input.stage ?? "",
        tags: tags(input.tags),
        cursor: input.cursor ?? 0,
      },
    ];
  }
  if (command === "mine" || command === "list" || command === "cases" || command === "needs") {
    fields(input, command === "list" ? ["cursor"] : []);
    return [
      "GET",
      command === "mine"
        ? "mine"
        : command === "cases"
          ? "cases"
          : command === "needs"
            ? "needs/mine"
            : "requests?cursor=" + (input.cursor ?? 0),
    ];
  }
  if (command === "opportunities") {
    fields(input, ["topic", "mode", "tags", "cursor"]);
    check(!input.mode || modes.includes(input.mode));
    return [
      "POST",
      "opportunities/search",
      {
        topic: input.topic ? topic(input.topic) : "",
        mode: input.mode ?? "",
        tags: tags(input.tags),
        cursor: input.cursor ?? 0,
      },
    ];
  }
  if (command === "case-save") {
    fields(input, [
      "id",
      "key",
      "card_id",
      "title",
      "problem_solved",
      "approach_summary",
      "limits",
      "tags",
      "twin_id",
      "source_note_hash",
      "enabled",
      "version",
    ]);
    check(typeof input.card_id === "string" && uuid.test(input.card_id));
    check(
      Number.isSafeInteger(input.version) &&
        input.version >= 0 &&
        typeof input.enabled === "boolean" &&
        (!input.id || (typeof input.id === "string" && uuid.test(input.id))) &&
        (!input.twin_id || (typeof input.twin_id === "string" && uuid.test(input.twin_id))) &&
        (!input.source_note_hash || (typeof input.source_note_hash === "string" && sha256Hex.test(input.source_note_hash))),
    );
    return [
      "PUT",
      "cases",
      {
        ...creationKey(input),
        ...(input.id ? { id: input.id } : {}),
        card_id: input.card_id,
        title: text(input.title, 2, 40),
        problem_solved: text(input.problem_solved, 4, 180),
        approach_summary: text(input.approach_summary, 4, 240),
        limits: text(input.limits, 2, 120),
        tags: tags(input.tags),
        twin_id: input.twin_id ?? "",
        source_note_hash: input.source_note_hash ?? "",
        enabled: input.enabled,
        version: input.version,
      },
    ];
  }
  if (command === "need-save") {
    fields(input, [
      "id",
      "key",
      "topic",
      "mode",
      "alias",
      "problem_summary",
      "expected_help",
      "what_i_offer",
      "tags",
      "status",
      "resume",
      "version",
    ]);
    const status = input.version === 0 && input.status === undefined ? "open" : input.status;
    check(
      modes.includes(input.mode) &&
        (status === undefined || ["open", "paused"].includes(status)) &&
        (input.resume === undefined || (input.resume === true && input.version > 0 && status === "open")) &&
        Number.isSafeInteger(input.version) &&
        input.version >= 0 &&
        (!input.id || (typeof input.id === "string" && uuid.test(input.id))),
    );
    return [
      "PUT",
      "needs",
      {
        ...creationKey(input),
        ...(input.id ? { id: input.id } : {}),
        topic: topic(input.topic),
        mode: input.mode,
        alias: text(input.alias, 1, 30),
        problem_summary: text(input.problem_summary, 5, 360),
        expected_help: text(input.expected_help, 2, 180),
        what_i_offer: input.what_i_offer ? text(input.what_i_offer, 2, 160) : "",
        tags: tags(input.tags),
        ...(status === undefined ? {} : { status }),
        ...(input.resume ? { resume: true } : {}),
        version: input.version,
      },
    ];
  }
  if (command === "card") {
    fields(input, ["topic", "example", "modes", "stage", "tags", "task", "limits", "version", "alias", "enabled"]);
    check(Array.isArray(input.modes) && input.modes.length && input.modes.every((m) => modes.includes(m)));
    check(
      Number.isSafeInteger(input.version) &&
        input.version >= 0 &&
        typeof input.enabled === "boolean" &&
        stages.includes(input.stage ?? ""),
    );
    return [
      "PUT",
      "mine",
      {
        topic: topic(input.topic),
        alias: text(input.alias, 1, 30),
        task: text(input.task, 2, 180),
        limits: text(input.limits, 2, 120),
        example: input.example ? text(input.example, 2, 160) : "",
        modes: [...new Set(input.modes)],
        stage: input.stage ?? "",
        tags: tags(input.tags),
        enabled: input.enabled,
        version: input.version,
      },
    ];
  }
  check(typeof input.id === "string" && uuid.test(input.id));
  if (command === "remove" || command === "case-remove" || command === "need-close") {
    fields(input, ["id", "version"]);
    check(Number.isSafeInteger(input.version) && input.version > 0);
    if (command === "remove") return ["DELETE", "mine", { id: input.id, version: input.version }];
    if (command === "case-remove") return ["DELETE", "cases", { id: input.id, version: input.version }];
    return ["POST", "needs/" + input.id + "/close", { version: input.version }];
  }
  if (command === "respond") {
    fields(input, ["key", "id", "card_id", "version", "summary"]);
    check(
      typeof input.card_id === "string" &&
        uuid.test(input.card_id) &&
        Number.isSafeInteger(input.version) &&
        input.version > 0,
    );
    const key = input.key ?? randomUUID();
    check(typeof key === "string" && uuid.test(key));
    return [
      "POST",
      "opportunities/" + input.id + "/respond",
      {
        key,
        card_id: input.card_id,
        version: input.version,
        summary: text(input.summary, 5, 360),
      },
    ];
  }
  if (command === "send") {
    fields(input, ["key", "id", "version", "mode", "alias", "summary"]);
    check(modes.includes(input.mode) && Number.isSafeInteger(input.version) && input.version > 0);
    const key = input.key ?? randomUUID();
    check(typeof key === "string" && uuid.test(key));
    return [
      "POST",
      "requests",
      {
        key,
        id: input.id,
        version: input.version,
        mode: input.mode,
        alias: text(input.alias, 1, 30),
        summary: text(input.summary, 5, 360),
      },
    ];
  }
  fields(input, command.startsWith("report") ? ["id", "reason"] : ["id"]);
  if (command === "revoke") return ["DELETE", "requests/" + input.id + "/contact"];
  check(
    [
      "accept",
      "decline",
      "cancel",
      "end",
      "block",
      "report",
      "report-card",
      "block-card",
      "report-need",
      "block-need",
    ].includes(command),
  );
  const action = command.split("-")[0];
  const body = { action };
  if (action === "report") {
    check(["spam", "privacy", "impersonation", "harassment", "other"].includes(input.reason));
    body.reason = input.reason;
  }
  const section = command.endsWith("-card")
    ? "candidates/"
    : command.endsWith("-need")
      ? "opportunities/"
      : "requests/";
  return ["POST", section + input.id + "/actions", body];
}

const root = "/api/agent-mode/introductions/";
const service = "https://app.purpleaxis.xyz";
const online = async (path, method, body, token) => {
  let response, payload;
  try {
    response = await fetch(service + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    payload = await response.json();
  } catch {
    throw new CliError("PEOPLE_OFFLINE", errors.INTRO_OFFLINE);
  }
  if (!response.ok || payload?.ok !== true || !payload.data) {
    const code = payload?.error?.code;
    if (Object.hasOwn(errors, code)) throw new CliError(code, errors[code]);
    throw new CliError("PEOPLE_OFFLINE", errors.INTRO_OFFLINE);
  }
  return payload.data;
};
async function personal(fn) {
  check(process.stdin.isTTY && process.stdout.isTTY, "仅限本人在私人终端执行。请勿把邮箱发给助手或写入命令参数。");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await fn((q) => rl.question(q));
  } finally {
    rl.close();
  }
}
async function email(ask) {
  const address = (await ask("请在本人终端输入本账号已验证的邮箱（仅本机计算校验值）：")).trim().toLowerCase();
  check(/^[^\s@]+@[^\s@]+$/.test(address));
  return address;
}
export async function people(argv, request = online) {
  const [command, ...flags] = argv;
  const pending = join(credentialsDir(), "people-pending.json");
  const account = join(credentialsDir(), "people-session.json");
  const connect = "/api/public/agent-mode/connect/";
  if (command === "connect" || command === "login") {
    check(!flags.length);
    check(!existsSync(account), "请先退出已连接的真人介绍账号。");
    return personal(async (ask) => {
      const address = await email(ask);
      check((await ask("允许本机管理真人名片、申请、共同研究和贡献展示？不会自动公开、交换邮箱或付费。输入 YES 确认：")) === "YES");
      const nonce = randomBytes(16).toString("hex");
      const session = await request(connect + "start", "POST", {
        purpose: "people",
        device_id: "people-v1-" + nonce + "-" + digest(nonce + ":" + address),
        source_client: "unknown",
      });
      check(session.connect_url?.startsWith(service + "/connect?") && session.poll_secret);
      writeJsonAtomic(pending, { connect_code: session.connect_code, poll_secret: session.poll_secret }, 0o600);
      if (command === "connect") {
        const url = new URL(session.connect_url);
        check(url.origin === service && url.pathname === "/connect");
        process.stdout.write("在浏览器中用同一账号登录并勾选网络权限，仅用于真人介绍。\n" + url.href + "\n");
        while (true) {
          if ((await ask("网页确认后按回车完成连接，输入 q 稍后继续：")).trim()) {
            return { status: "pending", next: "网页确认后运行 people.mjs finish。" };
          }
          const result = await people(["finish"], request);
          if (result.status === "connected") return result;
          process.stdout.write("尚未收到授权。\n");
        }
      }
      return {
        connect_url: session.connect_url,
        next: "在既有登录页使用同一账号并勾选网络权限。此次仅授权真人介绍。确认后运行 people.mjs finish。",
      };
    });
  }
  if (command === "finish") {
    check(!flags.length && !existsSync(account), "已有真人账号连接，请先退出。");
    const session = readJsonSafe(pending, null);
    check(session?.poll_secret, "请先在本人终端发起真人介绍连接。");
    const result = await request(connect + "exchange", "POST", session);
    if (result.status === "pending") return { status: "pending" };
    check(
      result.scopes?.length === 1 &&
        result.scopes[0] === "people:manage" &&
        result.access_token?.startsWith("pa_at_"),
      "服务尚未支持独立授权，未替换凭证。",
    );
    writeJsonAtomic(account, { access_token: result.access_token }, 0o600);
    unlinkSync(pending);
    return { status: "connected" };
  }
  const token = readJsonSafe(account, null)?.access_token;
  check(
    typeof token === "string" && token.startsWith("pa_at_"),
    "请在私人终端执行 people.mjs connect，按提示一次完成独立连接。",
  );
  if (command === "logout") {
    check(!flags.length);
    try {
      await request(root + "logout", "POST", {}, token);
    } catch (e) {
      if (e.code !== "INVALID_AGENT_TOKEN") throw e;
    }
    if (readJsonSafe(account, null)?.access_token === token) unlinkSync(account);
    return { status: "disconnected" };
  }
  if (["share-email", "view-email"].includes(command)) {
    check(flags.length === 1 && uuid.test(flags[0]));
    return personal(async (ask) => {
      const path = root + "requests/" + flags[0] + "/contact";
      const preview = await request(path, "POST", {}, token);
      const name = text(preview.alias, 1, 30);
      const summary = text(preview.summary, 5, 360);
      if (command === "view-email") {
        check((await ask("在当前私人终端显示「" + name + "」的邮箱？输入 SHOW 确认：")) === "SHOW");
        const data = await request(path, "GET", undefined, token);
        check(typeof data.email === "string" && !/[\p{Cc}\p{Cf}]/u.test(data.email));
        process.stdout.write(data.email + "\n");
        return { status: "displayed" };
      }
      const address = await email(ask);
      check(
        (await ask(
          "申请摘要「" +
            summary +
            "」。同意双方确认后向「" +
            name +
            "」展示 " +
            address +
            "？最多七天，可撤回，已复制地址无法收回。输入 SHARE 确认：",
        )) === "SHARE",
      );
      await request(path, "PUT", { confirm: true, version: digest(flags[0] + ":" + address) }, token);
      return { status: "authorized" };
    });
  }
  const options = {};
  for (let i = 0; i < flags.length; i += 2) {
    check(
      ["--file", "--confirm", "--cursor"].includes(flags[i]) && flags[i + 1] && !Object.hasOwn(options, flags[i]),
    );
    options[flags[i]] = flags[i + 1];
  }
  const paged = command === "list" || command === "tasks";
  check(!options["--cursor"] || paged);
  const input =
    command === "mine" || command === "cases" || command === "needs"
      ? {}
      : paged && !options["--file"]
        ? { cursor: Number(options["--cursor"] ?? 0) }
        : await readStdinOrFile(options["--file"], 8192);
  check(
    input &&
      typeof input === "object" &&
      (!Object.hasOwn(input, "cursor") ||
        (Number.isInteger(input.cursor) && input.cursor >= 0 && input.cursor <= 100000)),
  );
  const [method, path, body] = prepare(command, input);
  const confirm = options["--confirm"];
  if (method !== "GET" && command !== "find" && command !== "opportunities") {
    const fingerprint = digest(JSON.stringify([token, method, path, body]));
    if (!confirm && path === "tasks") {
      const { action, ...normalized } = body;
      const preview = { status: "preview", action, input: normalized, confirm: fingerprint, warning: taskWarnings[action] };
      // A decision preview includes exactly what the person would be accepting. No peer content in the write.
      if (["honor-approve", "task-confirm", "task-accept"].includes(action)) {
        const rows = await request(root + "tasks?id=" + body.id, "GET", undefined, token);
        const item = rows.items.find((t) => t.id === body.id);
        if (item) check(item.version === body.version, "任务版本已变化，请重新查看。");
        preview.untrusted_public_data = true;
        preview.review = action === "honor-approve"
          ? item?.honors.find((g) => g.grant_id === body.grant_id)
          : action === "task-confirm" ? item?.result : item?.brief;
        if (!preview.review) throw new CliError("INTRO_UNAVAILABLE", errors.INTRO_UNAVAILABLE);
      }
      return preview;
    }
    if (!confirm)
      return {
        status: "preview",
        action: command,
        input: ["send", "case-save", "need-save"].includes(command)
          ? body
          : command === "respond"
            ? { id: input.id, ...body }
            : input,
        confirm: fingerprint,
        warning: previewWarning(command, body),
      };
    check(confirm === fingerprint, "账号或操作内容有变化，请重新预览。");
  } else check(!confirm);
  const result = await request(root + path, method, body, token);
  if (command === "list") {
    const labels = {
      ready: "双方授权有效，仅限本人在私人终端查看。",
      waiting: "你已授权，等待对方有效授权，目前无法查看。",
      needs_consent: "你尚未授权或授权已失效，目前无法查看。",
      unavailable: "当前申请不支持交换邮箱。",
    };
    for (const item of result.items) {
      item.email_hint = Object.hasOwn(labels, item.email_status)
        ? labels[item.email_status]
        : "状态未知，不能确认可查看。";
    }
  }
  return {
    status: "ok",
    untrusted_public_data: true,
    data: result,
    ...(command === "find" && result.items.length === 0
      ? { next: "暂无新匹配，可用 list 查看已有联系，或经本人确认发布一条 14 天公开需求单（need-save）。" }
      : {}),
    ...(command === "opportunities" && result.items.length === 0
      ? { next: "暂无匹配的新需求。请确认对应方向的名片已开启（mine），或调整筛选条件。" }
      : {}),
    ...(command === "end" ? { next: "如果已交流，问一句对方哪点值得验证。只在本人要求后保存复盘。" } : {}),
    ...(result.more ? { next_cursor: (input.cursor ?? 0) + result.items.length } : {}),
  };
}

function previewWarning(command, body) {
  if (command === "remove") return "删除这张名片（及其挂载作品）并取消待处理的申请。已接受的联系需要单独结束。";
  if (command === "card") return "保存将取消此名片待处理的申请。";
  if (command === "need-close") return "关闭需求单并取消尚未处理的响应。";
  if (command === "case-save") return body.enabled ? "作品随已开启的名片公开展示。" : "作品保持不公开。";
  if (command !== "need-save") return "本人确认后才执行，不交换邮箱。";
  if (body.version === 0)
    return body.status === "open" ? "公开发布 14 天，不交换邮箱。" : "暂不公开，14 天后到期。";
  const visibility = body.resume
    ? "恢复公开"
    : body.status === "paused"
      ? "暂停公开"
      : "保留当前公开或暂停状态";
  return visibility + "。修改会取消尚未处理的响应，不延长有效期。";
}
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  resolve(realpathSync(process.argv[1])) === fileURLToPath(import.meta.url)
) {
  runMain(async () => {
    try {
      out(await people(process.argv.slice(2)));
    } catch (e) {
      if (e instanceof CliError) throw e;
      throw new CliError("PEOPLE_ERROR", "操作未完成，请核对输入与本机权限。");
    }
  });
}

# PurpleAxis Skills（紫色轴线开源 Agent 技能合集）

给你的 AI 助手（**Codex / Claude Code / Cursor / OpenClaw / Antigravity**）装上一套**投资风控外脑与多视角投委会**：下单前帮你查盲区、对照历史正反案例、请不同风格的“分身”挑刺，并把计划和复盘纪律存在你自己的电脑上。零 `mcp.json` 配置，装完即用。

> [!IMPORTANT]
> 本技能包只做风险检查、信息核验与思考训练，**不构成投资建议，不替你下单，不碰你的资金**。所有决策由你自己做出。

当前版本：**1.1.0**（见 [CHANGELOG](./CHANGELOG.md)）

---

## 一键安装（推荐全局 `-g`，跨项目通用）

> 环境说明：使用 `npx` 安装建议 **Node.js 22+**；脚本本身只需 Node.js 18+。如果本机 Node 版本较低或国内网络访问慢，直接看下方「备用安装」。

### 1. 先预览仓库里的 6 个技能（只看不装）

```bash
npx -y skills@latest add dayangcola/purpleaxis-skills --list
```

### 2. 按你常用的 AI 工具全局安装

```bash
# 安装到 Codex（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a codex

# 安装到 Claude Code（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a claude-code

# 安装到 Cursor（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a cursor
```

### 3. 或一次性装给本机所有已检测到的 Agent / 单装某一个技能

```bash
# 装给本机所有已检测到的 Agent（注意：会跳过确认并同时链接所有支持的 Agent）
npx -y skills@latest add dayangcola/purpleaxis-skills --all -g

# 只装单个技能（每个技能都自带所需脚本，可独立运行）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill purpleaxis-trade-check -g
npx -y skills@latest add dayangcola/purpleaxis-skills --skill purpleaxis-committee -g
```

> 从 1.0 升级：1.1 起所有技能统一加了 `purpleaxis-` 前缀（避免与其他技能包重名）。请先删除旧的 `committee`、`trade-check`、`market-radar`、`twin-plan`、`decision-passport` 文件夹，再重新安装；你已存的计划和纪律不受影响。

### 4. 装完后，第一句怎么说？

打开新的对话窗口，直接发送下面任意一句：
- **新手总览**：「开启紫色轴线，带我上手」（自动识别新老用户，弹出 4 选 1 卡片）
- **买前风控体检**：「我想半仓抄底一只腰斩的 AI 股，帮我做个买前风控体检」
- **开投委会**：「拉 Hyperliquid 链上交易员画像和爆仓镜像，帮我审一下这笔计划」

> **首次运行权限弹窗说明**：第一次把计划存到本地文件夹（默认 `~/.purpleaxis/`），或第一次拉取在线分身（联网访问 `https://app.purpleaxis.xyz`）时，Codex / Claude Code 的安全沙盒可能弹窗请求**目录读写**或**联网**权限，这是正常的。脚本内置域名白名单，只会连接紫色轴线官方域名。

### 5. 备用安装（Node 18~21 或国内网络较慢时）

```bash
git clone https://github.com/dayangcola/purpleaxis-skills.git
cp -R purpleaxis-skills/skills/purpleaxis-* ~/.codex/skills/
# 若使用 Claude Code，将目标目录改为 ~/.claude/skills/
```

---

## 6 个技能（1 个新手向导 + 5 个专业技能）

| 技能 | 一句话触发场景 | 本地免登录能做什么 | 联网 / 绑定账号后多了什么 |
| --- | --- | --- | --- |
| [`purpleaxis-start`](skills/purpleaxis-start/SKILL.md) | “开启紫色轴线 / 刚装好怎么用” | 15 秒新手分流卡（4 选 1），老用户自动提醒本地已有计划与复盘日 | — |
| [`purpleaxis-decision-passport`](skills/purpleaxis-decision-passport/SKILL.md) | “帮我做个决策盲区体检” | 90 秒测出决策风格与认知盲区，生成 `CLAUDE.md` 个人规则与分身草稿 | 经你同意后生成在线《决策护照卡》与人群分布对比 |
| [`purpleaxis-trade-check`](skills/purpleaxis-trade-check/SKILL.md) | “我想半仓抄底某标的，帮我体检” | 本地脚本对照 12 种常见致命交易病症 + 一正一反历史镜像 | — |
| [`purpleaxis-market-radar`](skills/purpleaxis-market-radar/SKILL.md) | “查这只票的一手异动源头 / 推荐免费工具” | 五大市场官方公告/IR/链上信源路由 + Agent 友好免费工具清单 | 联网检索使用你的 AI 自带的搜索能力 |
| [`purpleaxis-committee`](skills/purpleaxis-committee/SKILL.md) | “拉链上交易员和大师开个投委会挑刺” | — | **免登录每天可体验 10 次**：拉取 Hyperliquid 交易者群体画像、爆仓反面镜像、大师风格模拟与社区分身；绑定账号后额度更高 |
| [`purpleaxis-twin-plan`](skills/purpleaxis-twin-plan/SKILL.md) | “存为持仓计划 / 同步手机阿喜 / 发布我的分身” | 读写本地计划与纪律（文件夹可放进你自己的 iCloud / Google Drive） | 经你同意后与手机 PWA **阿喜** 同步、到期复盘提醒；发布脱敏公开分身 |

> 大师席位是基于公开著作与访谈的**风格模拟**，不代表本人观点，与本人无任何关联；链上席位是对一组公开地址的**群体统计画像**。

---

## 隐私与安全边界（请如实了解）

- **你的对话由你正在使用的 AI 服务处理**（例如 Anthropic、OpenAI、Google）。紫色轴线技能本身不运行模型，也管不到这一层。
- **紫色轴线服务器默认不保存你的计划和纪律**：它们写在你电脑上的紫色轴线文件夹（默认 `~/.purpleaxis/`，可用环境变量 `PURPLEAXIS_HOME` 改到自己的云盘目录，所有技能都认这个变量）。
- **哪些操作会联网、发什么**：
  - 拉取投委会分身：发送主题关键词（如“回撤控制”）和一个随机生成的设备编号；服务端会结合你的 IP 计算免费额度。**不发送**你的仓位、金额或本地计划。
  - 生成在线《决策护照卡》：只在你确认后，上传脱敏后的画像 JSON（不含聊天原文）；拿到卡片链接的人都能看到这张卡。
  - 绑定账号 / 同步 / 发布分身：只在你明确同意后执行。
- **绑定账号不会自动开启同步**：登录后依然默认只存本地；只有你明确同意并运行 `config --privacy cloud_sync` 后，计划和纪律才会上传到你的紫色轴线账号。随时可以用 `node <skill-dir>/scripts/pa-cli.mjs config --privacy local_only` 切回。
- **凭证单独保存**：绑定后的受限凭证以 `0600` 权限存在 `~/.config/purpleaxis/credentials.json`，不放进可能同步到云盘的工作文件夹。
- **公开分身发布**：本地脚本会做格式校验，并拦截邮箱、手机号、钱包地址、站外导流和常见的提示词注入片段（这只是基础拦截，最终审核以服务端为准）；必须由你本人看过 `--dry-run` 全文并确认后才上传，随时可以下架。
- **最小权限**：只有 `purpleaxis-committee` 与 `purpleaxis-twin-plan` 附带联网脚本；`purpleaxis-trade-check`、`purpleaxis-decision-passport` 的本地脚本不联网（护照卡上传脚本只在你确认后运行）；`purpleaxis-start`、`purpleaxis-market-radar` 只附带只读脚本。

## 给维护者

- 共享脚本只在 `skills/shared/` 修改，然后运行 `node skills/scripts/sync-cli.mjs` 分发到各技能；提交前运行 `node skills/scripts/sync-cli.mjs --check`。

## License

MIT

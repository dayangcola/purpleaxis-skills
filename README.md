# PurpleAxis Skills（紫色轴线开源 Agent 技能合集）

Open-source Agent Skills for [PurpleAxis (紫色轴线)](https://app.purpleaxis.xyz) — 把你的个人 AI 助手（**Codex / Claude Code / Cursor / OpenClaw / Antigravity**）升级为硬核的**个人投资风控外脑与动态分身圆桌**。**大模型推理算力 100% 运行在你本机，私密本金不出境，零 `mcp.json` 配置开箱即用。**

---

## Quick Install（一键安装）

### 方式 1：通过 `skills` CLI 安装（推荐）

```bash
# 全套 5 个技能一键装齐
npx skills add dayangcola/purpleaxis-skills --all

# 或按需安装单个子技能（例如买前风控体检 / 动态分身投委会）
npx skills add dayangcola/purpleaxis-skills --skill trade-check
npx skills add dayangcola/purpleaxis-skills --skill committee
```

### 方式 2：Git 克隆复制 / 软链接到你的本地技能目录

```bash
git clone https://github.com/dayangcola/purpleaxis-skills.git
cp -R purpleaxis-skills/skills/* ~/.codex/skills/   # Codex
# 或复制到 ~/.claude/skills/                        # Claude Code
```

---

## 5 大专注子技能（按对话意图渐进加载，省 Token 不串味）

| 子技能 | 一句话触发示例 | 纯本地免登录可做什么 | 连接紫色轴线解锁什么 |
| --- | --- | --- | --- |
| [`decision-passport`](skills/decision-passport/SKILL.md) | “帮我做个决策盲区体检” | 90 秒测出决策风格与高频盲区，生成 `CLAUDE.md` 个人协作规则与初始分身草稿 | 生成在线可分享《决策护照卡》与人群分布对比 |
| [`trade-check`](skills/trade-check/SKILL.md) | “我想半仓抄底某腰斩股，帮我体检” | 本地脚本扫描 **12 大致命交易病症** + 禁止事后诸葛亮的牛熊正反历史案例降温 | 将带硬止损的计划归档，无缝衔接链上分身圆桌会诊 |
| [`market-radar`](skills/market-radar/SKILL.md) | “查这只标的的一手异动源头 / 推荐免费工具” | 五大市场 L1 官方公告/IR/链上信源核验 + Agent 友好免费数据源配方 | 按「事实 / 你写的 / 推测」三分法对齐你的既有持仓纪律 |
| [`committee`](skills/committee/SKILL.md) | “拉链上聪明钱和大师开个投委会挑刺” | **免登录每天免费体验 2 次全部公开分身**（本机算力主持正反方交锋圆桌） | 网页 **Google / 邮箱一键绑定（免邀请码）** 解锁高额度调用动态刷新的 **Hyperliquid 实盘赢家 & 链上爆仓反面镜像** |
| [`twin-plan`](skills/twin-plan/SKILL.md) | “存为持仓计划 / 同步手机阿喜 / 发布公开分身” | 读写本地 `~/.purpleaxis/`（可通过 `PURPLEAXIS_HOME` 放到你自己的 iCloud / Google Drive） | 与手机端 **阿喜** 双向增量同步记忆与到期复盘提醒；将脱敏公开分身发布到紫色轴线网络并获客观纪律徽章 |

---

## Privacy & Security（隐私与安全机制）

- **Local-first & 自带算力**：日常推演、买前病症检查与网页检索完全在你本机完成；支持随时运行 `node skills/twin-plan/scripts/pa-cli.mjs config --privacy local_only` 切换为**纯本地/个人云盘隐私模式**。
- **零明文密钥配置**：需要连接账号时，运行 `login` 弹出浏览器短链，使用 **Google 或邮箱一键确认授权**；受限访问凭证以 `0600` 权限独立保存在 `~/.config/purpleaxis/credentials.json`（与云盘工作区物理隔离）。
- **Explicit opt-in & 双重清洗**：公开发布分身画像（`twin-card-v1`）前，必须先通过 `--dry-run` 本地脱敏自检并由你本人逐项确认；本地与服务端双重拦截邮箱、手机号、钱包地址、站外导流号及提示词注入（Prompt Injection），且支持随时一键下架。

## License

MIT

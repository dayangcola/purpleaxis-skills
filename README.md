# PurpleAxis Skills（紫色轴线开源 Agent 技能合集）

把你的个人 AI 助手（**Codex / Claude Code / Cursor / OpenClaw / Antigravity**）升级为硬核的**个人投资风控外脑与动态分身圆桌**——**推理算力 100% 运行在你本机，私密本金不出境，零 `mcp.json` 配置开箱即用**。

---

## 一键安装（推荐全局 `-g`，跨项目通用）

> 环境说明：使用 `npx` 一键安装建议 **Node.js 22+**；如果本机 Node 版本较低（`>= 18`）或国内网络访问慢，直接看下方「备用离线/克隆安装」。

### 1. 先预览仓库里的 6 个技能（只看不装）

```bash
npx -y skills@latest add dayangcola/purpleaxis-skills --list
```

### 2. 按你常用的 AI 工具全局安装（推荐，不刷屏、不污染当前代码库）

```bash
# 安装到 Codex（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a codex

# 安装到 Claude Code（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a claude-code

# 安装到 Cursor（全局跨项目）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill '*' -g -a cursor
```

### 3. 或一次性装给本机所有已检测到的 Agent / 单装某一个子技能

```bash
# 全量装齐给本机所有已检测到的 Agent（注意：会跳过确认并同时链接所有支持的 Agent）
npx -y skills@latest add dayangcola/purpleaxis-skills --all -g

# 只先装单个子技能尝鲜（例如买前风控体检 / 动态分身投委会）
npx -y skills@latest add dayangcola/purpleaxis-skills --skill trade-check -g
npx -y skills@latest add dayangcola/purpleaxis-skills --skill committee -g
```

### 4. 装完后，第一句怎么说？（直接复制发给你的 AI）

打开新的 Codex / Claude Code / Cursor 对话窗口，直接发送下面任意一句即可自动激活：
- **新手总览问候**：「开启紫色轴线，带我上手」（自动识别新老用户，弹出 4 选 1 卡片）
- **做一次买前风控体检**：「我想半仓抄底一只腰斩的 AI 股，帮我做个买前风控体检」
- **拉链上聪明钱开投委会**：「拉 Hyperliquid 链上实盘赢家和爆仓镜像分身，帮我审一下这笔计划」

> **首次运行权限弹窗说明**：当你首次执行“拉取在线动态分身”或“把记忆/计划存到本地 `~/.purpleaxis/`”时，Codex / Claude Code 的默认安全沙盒可能会弹窗请求**目录读写权限**或**联网访问 `https://app.purpleaxis.xyz`**——这是正常行为，点击允许即可。脚本已内置官方域名白名单，绝不会向任何第三方地址发送请求。

### 5. 备用安装（Node 18~21 或国内网络较慢时）

```bash
git clone https://github.com/dayangcola/purpleaxis-skills.git
cp -R purpleaxis-skills/skills/purpleaxis-start purpleaxis-skills/skills/decision-passport purpleaxis-skills/skills/trade-check purpleaxis-skills/skills/market-radar purpleaxis-skills/skills/committee purpleaxis-skills/skills/twin-plan ~/.codex/skills/
# 若使用 Claude Code，将目标目录改为 ~/.claude/skills/
```

---

## 6 大技能合集（1 个新手向导 + 5 个专业技能，按需渐进加载）

| 子技能目录 | 一句话触发场景 | 本地免登录能做什么 | 连接紫色轴线后端解锁什么 |
| --- | --- | --- | --- |
| [`purpleaxis-start`](skills/purpleaxis-start/SKILL.md) | “开启紫色轴线 / 刚装好怎么用” | 15 秒新手欢迎分流卡（4 选 1），老用户自动提醒本地已有计划与复盘日 | 衔接所有专业技能与手机端同步 |
| [`decision-passport`](skills/decision-passport/SKILL.md) | “帮我做个决策盲区体检” | 90 秒测出决策风格与认知盲区，生成 `CLAUDE.md` 个人规则与分身草稿 | 生成在线《决策护照卡》与真实人群分位对比 |
| [`trade-check`](skills/trade-check/SKILL.md) | “我想半仓抄底某标的，帮我体检” | 本地脚本扫描 12 大致命交易病症 + 禁止事后诸葛亮的牛熊正反历史镜像降温 | 将修正后的计划一键归档，衔接链上分身会诊 |
| [`market-radar`](skills/market-radar/SKILL.md) | “查这只票的一手异动源头 / 推荐免费工具” | 五大市场 L1 官方公告/IR/链上信源路由核验 + Agent 友好免费工具配方（纯本地无联网脚本） | 结合你已有的持仓计划与纪律按三分法输出 |
| [`committee`](skills/committee/SKILL.md) | “拉链上聪明钱和大师开个投委会挑刺” | **匿名每天免费体验 10 次全部公开分身**（本机算力主持多席位正反交锋圆桌） | 邮箱 / Google 一键绑定（免邀请码）解锁高额度调用动态刷新的 **Hyperliquid 赢家 & 爆仓反面镜像** |
| [`twin-plan`](skills/twin-plan/SKILL.md) | “存为持仓计划 / 同步手机阿喜 / 发布我的分身” | 读写本地 `~/.purpleaxis/`（可设为自己的 iCloud / Google Drive 目录） | 与手机 PWA **阿喜** 双向增量同步记忆与到期复盘提醒；将脱敏公开分身发布到紫色轴线网络并获客观纪律徽章 |

---

## 隐私与安全边界

- **官方域名硬白名单**：`pa-cli.mjs` 与 `publish-passport.mjs` 仅允许连接 `https://app.purpleaxis.xyz`（及本地开发调试回环地址），拒绝任意第三方外网域名。
- **免配明文 API Key**：需要绑定账号时，弹出浏览器短链用 **Google 或邮箱一键确认**；受限凭证以 `0600` 权限独立存于 `~/.config/purpleaxis/credentials.json`（与云盘工作区物理隔离）。
- **双模式隐私开关**：未登录时默认 `local_only` 纯本地保存（绝不后台上传）；绑定账号后默认启用确认式同步（`cloud_sync`）以联通手机阿喜，也可随时运行 `node <skill-dir>/scripts/pa-cli.mjs config --privacy local_only` 锁回纯本地/自有云盘模式。
- **公开发布双重安检**：公开分身画像（`twin-card-v1`）在本地与服务端均经过严格 Schema 白名单、PII 敏感信息拦截与防提示词注入（Prompt Injection）清洗，且必须经用户本人查看 `--dry-run` 全文确认后才上传托管，随时可一键下架。

## License

MIT

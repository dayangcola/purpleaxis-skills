# PurpleAxis Decision Passport Skill (`purpleaxis-decision-passport`)

一个轻量、开源、零模型服务端成本的 Agent Skill：3 分钟帮用户扒出**决策风格、认知盲区与 AI 协作偏好**，输出可直接贴进 `CLAUDE.md` / System Prompt 的个人规则，并可选生成紫色轴线在线《决策护照卡》与长期记忆档案。

## 目录结构

- `SKILL.md`：给 Claude Code / Codex / OpenClaw / Cursor / Antigravity 读取的交互与脱敏规范。
- `scripts/publish-passport.mjs`：零外部依赖的 Node.js 脚本（Node >= 18），负责 Schema 校验、隐私基础检查、`CLAUDE.md` 片段渲染及可选上传。

## 本机试跑方式（Step 1 验证）

### 1. 先测试脚本校验与 Prompt 渲染（无需联网）

```bash
node skills/purpleaxis-decision-passport/scripts/publish-passport.mjs --dry-run <<'EOF'
{
  "schema_version": "decision-passport-v1",
  "source_client": "claude-code",
  "locale": "zh-CN",
  "entry_mode": "quiz_6",
  "archetype": {
    "code": "calculated-skeptic",
    "title": "冷峻算账派",
    "one_liner": "先算最坏底线再看上行空间；厌恶空洞安慰，但容易因过度防卫错过非对称机会。"
  },
  "decision_traits": {
    "risk_tolerance": "moderate_low",
    "stop_loss_discipline": 4,
    "sunk_cost_vulnerability": 3,
    "fomo_susceptibility": 2,
    "uncertainty_style": "scenario_first"
  },
  "cognitive_blind_spots": [
    "在已投入大量时间沉没成本的方向上，倾向于反复延长观察期",
    "信息过载时容易用“再调研两天”替代不可逆拍板"
  ],
  "personal_rules": [
    "重大决策前必须先写下最坏情况的硬止损线与退出时间",
    "情绪上头或 FOMO 触发后 24 小时内不做不可逆决定"
  ],
  "ai_collaboration_preferences": {
    "depth": "deep",
    "evidence_density": "high",
    "caveat_style": "compact",
    "challenge_level": "direct_pushback"
  }
}
EOF
```

### 2. 在本机 Agent 里体验真实对话

- **Claude Code / Cursor / Codex**：把 `skills/purpleaxis-decision-passport` 复制或软链接到你的本地 skills 目录（例如 `~/.claude/skills/purpleaxis-decision-passport`），新开对话说“帮我做个决策偏好体检”即可体验完整流程。
- 在 Step 2 后端接口上线前，对话最后一步可先用 `--dry-run` 验证上传数据结构。

## 隐私与安全约束

- 绝不上传聊天原文、真实姓名、邮箱、手机号、钱包地址或具体资产金额。
- 脚本内置基础敏感信息拦截（邮箱、手机号、0x 钱包地址）及 4KB 体积上限。
- 上传动作仅在用户查看脱敏 JSON 并明确同意后触发。

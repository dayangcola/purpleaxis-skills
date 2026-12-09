# PurpleAxis Skills

Open-source Agent Skills for [PurpleAxis (紫色轴线)](https://app.purpleaxis.xyz).

## Available Skills

### `decision-passport`（AI 决策与偏好护照）

3 分钟在你的 AI 工具里完成一次硬核决策体检：
- 扒出你的**决策风格原型、5 维特征、高频认知盲区与个人硬纪律**；
- 立即生成一段可直接贴进 `CLAUDE.md` / System Prompt 的**个人 AI 理性协作规则**（纯本地免费运行，烧你自己的模型额度）；
- 可选一键生成在线可分享的《决策护照卡》（含人群分布对比），并支持登录紫色轴线认领为长期档案。

## Quick Install

### Claude Code / Cursor / Codex / OpenClaw

```bash
git clone https://github.com/dayangcola/purpleaxis-skills.git
cp -R purpleaxis-skills/skills/decision-passport ~/.claude/skills/decision-passport
```

Or install via skills CLI (if supported by your agent):

```bash
npx skills add dayangcola/purpleaxis-skills
```

安装完成后，在新对话里直接对你的 AI 说：
> “帮我做个决策偏好体检” / “Run decision passport”

## Privacy & Transparency

- **Local-first**：整个体检过程与 `CLAUDE.md` 规则生成完全在你本地的 AI 对话里完成。
- **Explicit opt-in**：只有当你查看完**脱敏结构化 JSON** 并明确同意生成在线卡片时，脚本才会向 `https://app.purpleaxis.xyz/api/public/skill-passport` 发送请求。
- **Strict sanitization**：不上传任何聊天原文、真实姓名、邮箱、手机号、钱包地址或具体资产金额（见 [`publish-passport.mjs`](skills/decision-passport/scripts/publish-passport.mjs) 源码审计）。

## License

MIT

# Changelog

## 1.1.0（2026-12-15）

### 破坏性变更
- 所有技能统一加 `purpleaxis-` 前缀：`committee` → `purpleaxis-committee`、`trade-check` → `purpleaxis-trade-check`、`market-radar` → `purpleaxis-market-radar`、`twin-plan` → `purpleaxis-twin-plan`、`decision-passport` → `purpleaxis-decision-passport`。升级时请先删除旧文件夹再重新安装；本地数据不受影响。

### 修复
- 所有脚本统一本地路径约定（`skills/shared/workspace.mjs`）：工作区 `PURPLEAXIS_HOME`（兼容旧变量 `PURPLEAXIS_WORKSPACE`），配置 `<工作区>/config.json`，凭证 `PURPLEAXIS_CONFIG_DIR`。修复之前各技能读写不同目录、新手向导和体检技能永远把隐私状态报成“只存本地”的问题。
- `sync` 只把本次实际上传的条目标记为已同步；超出单次上限的条目留到下次，格式不符合云端要求的条目会列出原因，不再被静默标记后永远漏传。
- 统一计划 / 纪律的数据格式；`save-local` 带 `client_item_id` 时改为更新（支持只传部分字段），不再重复追加；新增 `list` 命令，技能文档不再让 Agent 直接手改 JSON 文件。
- `check-plan.mjs` 实现全部 12 种病症，缺少输入的病症会列在 `not_evaluated`；增加输入大小与数值校验。

### 安全与合规
- README 与各技能的隐私说明改为如实描述（对话由所用 AI 服务处理；列明哪些操作会联网、发送什么）。
- 补充“不构成投资建议”声明；大师席位注明为基于公开著作的风格模拟；链上统计数字注明样本范围。
- 生产脚本默认不再接受测试域名 `agent-mode.fixture.local`（仅在 `PURPLEAXIS_ALLOW_FIXTURE_ORIGIN=1` 时用于自动化测试）。
- 服务端匿名额度改为按 IP 与设备编号双重计数，删除本地配置无法再无限刷新额度。

## 1.0.0（2026-12-14）
- 首个公开版本：6 个技能（新手向导、决策护照、买前体检、一手信源雷达、动态分身投委会、计划与同步）。

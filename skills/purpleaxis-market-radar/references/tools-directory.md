# Agent 时代投资工具严选导航（Agent-Friendly Tools Directory）

以下是经过实测筛选、对本地 Agent（Codex / Claude Code / Cursor / OpenClaw）最友好、优先零门槛或免费档够用的工具矩阵：

| 投研场景 | 推荐工具 / 数据源 | 覆盖市场 | 费用门槛 | Agent 接入友好度与调用配方 | 实测避坑提醒 |
| --- | --- | --- | --- | --- | --- |
| **多市场基础行情与 K 线** | **Yahoo Finance / 东方财富公开行情页** | 美股 / 港股 / A股 / ETF | 免费 | Agent 可直接用 Python `yfinance` 或轻量 HTTP 抓取日线、估值倍数与历史分红 | 非官方抓取不要高频并发；盘中实时秒级报价可能有 15 分钟延迟（不适合超短高频） |
| **加密衍生品与费率拥挤度** | **Hyperliquid Info API** | 加密永续与现货 | 完全免费、免 Key | 直接 `POST https://api.hyperliquid.xyz/info`（例如 `{"type":"metaAndAssetCtxs"}` 秒拿全市场实时价格、资金费率与持仓量） | 数据极干净且为真实链上撮合状态，适合买前核查多空拥挤度 |
| **DeFi 基本面与稳定币流动性** | **DefiLlama Open API** | 全链 DeFi / 稳定币 | 核心接口免费免 Key | 直接 `GET https://api.llama.fi/protocols` 或稳定币历史净流入，零注册直连 | 看协议估值时务必对比 `Fees`（总费用）与 `Revenue`（扣除代币激励后的净留存） |
| **美股财报与机构 13F** | **SEC EDGAR REST API** | 美股全市场 | 官方永久免费、免 Key | `data.sec.gov/api/xbrl/companyfacts/CIK{10位}.json`，只需在请求头带合规 `User-Agent` 即可拉取十几年标准化财务事实 | 严禁不带 `User-Agent` 裸请求（会被 SEC 403 限流）；每秒请求控制在 5 次以内 |
| **事件隐含概率定价** | **Polymarket Gamma API** | 宏观 / 科技 / 监管事件 | 免费只读免 Key | `GET https://gamma-api.polymarket.com/events?closed=false&limit=20` 查看市场对重大事件的实时定价 | 重点看 `volume` 与 `liquidity`：成交额低于 $50k 的冷门盘口参考价值有限 |
| **多源聚合开源终端** | **OpenBB Platform (ODP)** | 宏观 / 股票 / 期权 | 核心开源免费（付费源 BYO Key） | 支持本地启动 OpenBB MCP Server，把用户自己的 Alpha Vantage / Finnhub 免费 Key 统一挂载给 Agent | 适合重度量化与跨表对比用户；普通用户先用上面免 Key 直连源更轻快 |
| **动态实盘分身与纪律校准** | **PurpleAxis `pa-cli`** | 跨市场风控与分身圆桌 | 匿名每天限免 10 次；注册解锁高额度 | 本技能包已内置 `node scripts/pa-cli.mjs twins --pull`，无需单独改 `mcp.json` | 补齐通用行情工具没有的「Hyperliquid 赢家纪律 + 爆仓反面镜像 + 个人跨端长期记忆」 |

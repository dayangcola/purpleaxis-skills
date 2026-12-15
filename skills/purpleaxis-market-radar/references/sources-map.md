# 五大市场一手高信噪比信源路由地图（Sources Map）

让 Agent 联网检索时，优先用 `site:` 或直达以下一级源头，避开内容农场与二手洗稿号：

## 1. 美股（US Equities）
- **L1 法定财报与重大事件**：SEC EDGAR (`sec.gov/edgar/searchedgar/companysearch`) —— 重点查 `10-K`（年报）、`10-Q`（季报）、`8-K`（重大突发事件）、`Form 4`（高管内部人买卖）、`13F-HR`（机构季度持仓）。
- **L1 公司官方**：目标公司官网 `Investor Relations / Newsroom`（新品参数、官方指引电话会 Transcript 以此为准）。
- **避坑提醒**：英文 SEO 聚合站自动生成的“Why XXX Stock Moved Today”多为机器拼凑滞后软文，必须回溯当天是否有 `8-K`、财报指引修正或行业龙头连带披露。

## 2. 港股（HKEX）
- **L1 法定披露**：港交所「披露易」(`hkexnews.hk`) —— 业绩公告、盈利预警（盈喜/盈警）、股权披露（大股东增减持）、配股/供股融资公告。
- **避坑提醒**：港股小盘股需高度警惕社媒“微信群老师”唱多配合庄家配售派发，凡无披露易正式公告支撑的“潜在并购”一律视为高危噪音。

## 3. A 股（CN A-Shares）
- **L1 法定披露**：巨潮资讯网 (`cninfo.com.cn`)、上交所 (`sse.com.cn`)、深交所 (`szse.cn`)、北交所 (`bse.cn`) —— 重点核查业绩预告修正、问询函回复、股东减持预披露、限售股解禁表。
- **L1 行业与宏观**：国家统计局 (`stats.gov.cn`)、中国人民银行 (`pbc.gov.cn`)。
- **避坑提醒**：盘中流传的无抬头“电话会议纪要截图”假消息率极高，务必交叉核查当日互动易官方回复或盘后澄清公告。

## 4. 加密资产与链上衍生品（Crypto & On-Chain）
- **L1 协议与核心代码库**：Bitcoin Core (`bitcoincore.org`)、Ethereum Foundation Blog (`blog.ethereum.org`)、目标协议官方 GitHub Releases 与治理论坛（Governance Proposals / Snapshot）。
- **L1 链上与衍生品公开实盘数据**：
  - **Hyperliquid 公开 Info API** (`api.hyperliquid.xyz/info`)：真实资金费率（Funding Rate）、未平仓合约量（Open Interest）、公开排行榜与清算数据（零注册公开可读）；
  - **DefiLlama** (`defillama.com` / 免费公开 API `api.llama.fi`)：各链 TVL、稳定币净流入流出、协议真实费用收入（区分刷量补贴与真实收入）。
- **避坑提醒**：警惕代币大额解锁（Token Unlocks）前夕突然密集出现的 KOL 宏大叙事利好。

## 5. 全球宏观与事件赔率（Macro & Prediction Markets）
- **L1 央行与利率**：美联储 (`federalreserve.gov`)、FRED 经济数据库 (`fred.stlouisfed.org`)、美国劳工统计局 (`bls.gov`)。
- **真金白银赔率参照**：Polymarket (`gamma-api.polymarket.com`) —— 查看市场参与者用真金白银下注的宏观降息、监管法案与行业事件实时隐含概率（注意核查对应资金池深度，浅池易被单一大户操纵）。

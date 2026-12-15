# 十二项规则的输入与适用条件

字段可省略。布尔量只用 true、false 或 null，缺失与未知均不推断。所有阈值仅供规则检查，不代表个人风险承受能力。研究任务不适用交易检查。

| 编号 | 输入与判断依据 |
| --- | --- |
| AP-01 | 短期催化 `driver=short_term_catalyst`，结合 `has_hard_stop_price`、`has_time_stop` 和 `underwater_plan` 核对退出约束。 |
| AP-02 | 仅凭跌幅或担心踏空（`buying_because_dropped_alot` 或 `driver=dip_or_fomo`），且 `invalidation_conditions_count` 明确为零。 |
| AP-03 | `position_pct` 与 `leverage` 同时已知才计算敞口。超过 30%、杠杆大于 1 且超过 15%、短线等明确无止损且超过 20% 时核查。 |
| AP-04 | `binary_event_within_days` 在七天内且有杠杆或敞口超过 20%。 |
| AP-05 | `underwater_plan` 可选 hard_stop、hold_long_term、add_more。浮亏时计划继续加仓需检查累计投入和原假设。 |
| AP-06 | `chasing_recent_surge` 表示近期上涨驱动决策。 |
| AP-07 | `after_recent_big_loss` 仅记录大亏后的情境，不能推断用户有报复性动机。 |
| AP-08 | `profit_plan` 可选 scale_out_or_trailing、sell_all_on_small_gain。对照亏损后处理是否对称，长期配置不套用。 |
| AP-09 | `info_source` 可选 primary_verified、secondary_media、social_rumor。间接信息需核实。 |
| AP-10 | 同主题风险敞口 `same_theme_exposure_pct` 超过 40% 时核对相关性。 |
| AP-11 | 结合 `funds_needed_within_months`、杠杆、敞口和长期配置 `driver=long_term_allocation` 核对期限冲突。 |
| AP-12 | 检查 `has_review_date`、`invalidation_conditions_count` 及适用时的 `has_hard_stop_price`。未提供不能推断明确缺失。 |

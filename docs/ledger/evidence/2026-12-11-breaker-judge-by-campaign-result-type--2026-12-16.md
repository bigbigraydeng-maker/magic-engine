# 证据 · 2026-12-11-breaker-judge-by-campaign-result-type · 2026-12-16
fetched_at: 2026-12-16T02:05+13:00（效果核对 outcome-check-weekly）
查了什么：
1. 老版 ME 库 action_runs，triggered_by_ref='circuit-breaker@internal'、客户 CTS、created_at > 2026-12-08 的全部记录。
2. 同库 flywheel_actions 里熔断事件（payload.subject_key / campaign_name / rules），同一时间段。
3. Meta 只读接口：CTS 攒播放量系列（Pool builder · ThruPlay）和「看过我们的人」表单系列 12-12 至 12-15 每天花费与结果种类。
数字：
- 修复前：UTC 12-08、12-09、12-10 三次每日熔断都给攒播放量系列出了暂停卡（规则 cpl_zero_leads）。
- 判据窗口（UTC 12-12 17:00 之后）：熔断在 UTC 12-14 17:02 跑过并出卡 1 张，对象是「看过我们的人」表单系列（规则 cpl_over_target，结果种类是表单线索，按单次线索成本判，属正常判法）。
- 同一窗口攒播放量系列每天都在投、都有花费（12-12 至 12-15 共 4 天，结果种类 ThruPlay，没有线索），熔断给它出的暂停卡：0 张。
- 读全：两张表按时间段全量查询；Meta 4 天逐日数据完整返回。
结论：成。熔断在窗口内真跑过并且照常出卡，但不再给只攒播放量的系列出「没线索」暂停卡。

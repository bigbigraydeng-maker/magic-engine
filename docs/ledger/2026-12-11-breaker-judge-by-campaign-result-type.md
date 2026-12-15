---
id: 2026-12-11-breaker-judge-by-campaign-result-type
title: 熔断不再拿「没有线索」去判只攒播放量的广告系列，不再每天早上误出暂停卡
status: verified
owner: agent
decided_on: 2026-12-11
source: session:a89af4d1
verify_by: 2026-12-13
verify_how: 查 action_runs 里 triggered_by_ref='circuit-breaker@internal'、客户是 CTS、created_at 晚于 2026-12-12T17:00Z 的记录；CTS 攒播放量（ThruPlay）那个在投系列一张暂停卡都没有才算成。那天熔断没跑（没有任何熔断记录、也没有熔断提醒）写「判不了」，不算成。
done_on: 2026-12-11
done_ref: pr:4196
last_checked: 2026-12-16
check_note: 效果核对 12-16：熔断 UTC 12-14 真跑过并给表单系列出卡（正常判法）；攒播放量系列 12-12 至 12-15 天天在花钱、0 张暂停卡；修复前三天每天都误出卡
verified_ref: doc:docs/ledger/evidence/2026-12-11-breaker-judge-by-campaign-result-type--2026-12-16.md
---

PM 12-11 回「修误判」。熔断按客户的主结果（线索）去判每个在投系列，攒播放量的系列天生没线索，于是每天早上出一张「花了钱没线索」的暂停卡。
修在 `src/lib/ads-strategy/circuit-breaker/`：每个系列先用共享的 `resolveCoreMetric` 按它自己广告组的设置判结果种类，只有跟客户主结果同种才按单次结果成本判；别的种类不判；判不出种类不出卡只提醒。花费超每天上限和政策问题两条照旧对所有系列生效。
搬到新版要带走：熔断按单次结果成本判之前，先按系列自己广告组的结果种类过滤，判不出种类不出卡。

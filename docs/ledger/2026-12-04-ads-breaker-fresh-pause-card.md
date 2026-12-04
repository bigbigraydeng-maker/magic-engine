---
id: 2026-12-04-ads-breaker-fresh-pause-card
title: 熔断暂停卡过期后不再一直指回旧卡——旧卡作废就关掉记录、出一张能点的新卡
status: decided
owner: agent
decided_on: 2026-12-04
source: session:ca3e0d15
verify_by: 2026-12-11
verify_how: 合并上线后，查 flywheel_actions 里 action_type=ads.circuit_breaker_event、status=card_issued 的新行，它的 card_run_id 必须是当天新出的卡（action_runs 里 created_at 同一天、状态在等人点），不能是几天前已作废的旧卡；同一系列的旧暂停记录 payload.status 应变成 failed。两样都对算成
---
PM 12-04：「ME 里为什么不直接关闭任务卡？」「你先修复这个问题。有了问题及时预警，下一步呢？应该有新的方案马上顶上」。
查到的毛病：系列暂停卡过期没人点时，台账里那条记录还停在「等人点」，之后熔断每次都把这张已作废的卡交回去，页面上没有能点的暂停卡。一个在投系列连续几天超成本线都停不下来。
这一刀只修卡：过期就关掉旧记录、出新卡；没写出卡时间的老记录照旧等，不猜它过期。
后续两刀另开：出暂停卡时推 Telegram 并带上接班的备用广告；开投前的额度检查按停掉之后、脸书最新状态算。

---
id: 2026-11-10-ads-proposal-thresholds-confirmed
title: 放量建议和熔断门槛已按确认规则对齐
status: expired
owner: agent
decided_on: 2026-11-10
done_on: 2026-11-10
done_ref: pr:3744
source: doc:docs/ledger/2026-11-09-ads-circuit-breaker-propose-pause.md
verify_by: 2026-11-12
verify_how: 用假数据核对门槛：差一天、差一条、成本刚好等于目标或刚好两倍，都不出对应建议；过线才出卡。数据旧满 12 小时只有提醒待办。
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
素材放量：满 7 天、至少 10 条留资、单次成本不高于客户目标，每位客户每个新西兰日最多一张建议卡。
试投改放量：满 14 天、至少 30 个主结果、单次成本不高于目标。三成七成只提醒，不拦住。
放量改稳住没有自动规则，人点「标为稳住」。收回预算仍只走原来的放量收回卡。
熔断：主结果单次成本高于客户目标两倍才出确认卡。数据旧了 12 小时或更久只记提醒，不出暂停卡。
Ray 2026-11-10 已确认。只出卡，不新开广告写入。

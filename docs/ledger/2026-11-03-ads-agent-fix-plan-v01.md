---
id: 2026-11-03-ads-agent-fix-plan-v01
title: 广告 Agent 修复方案 v0.1：先做每日成绩单、追踪断了不自动停、在 ME 里一键调预算，回看和素材对比随后
status: expired
owner: pm
decided_on: 2026-11-03
source: session:f765a75f
verify_by: 2026-11-17
verify_how: PM 回话后第 1 刀上线满一周：广告健康页有每个组一行的成绩单，预算判断每天写出三态，10-29 / 11-01 回放能看出组 A 比组 C 便宜约 1.8 倍；PM 是否打开过
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
PM 11-03：广告结果、预算调整、素材最重要，WhatsApp 不重要；要求基于 75 份讲稿和闭环设计重出方案。方案 docs/specs/2026-11-03-ads-agent-fix-plan-v0.md（v0.1，魏征复审 2 条 P0、8 条 P1 已吸收）。
核心发现：预算规则不是坏了，是每天比完不写；人当天已在 Ads Manager 凭判断挪预算，规则门槛比人保守。按组加减预算的内核动作已上线却从没用过。
六刀全 A 级、Ray 亲手合；任何一刀生产回放对不上人的真实决定就停。等 PM 回话开第 1 刀。

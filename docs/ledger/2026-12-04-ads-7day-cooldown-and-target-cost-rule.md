---
id: 2026-12-04-ads-7day-cooldown-and-target-cost-rule
title: 广告改完 7 天不再动同一对象、没填目标成本不出改动卡（写进广告发布流程）
status: failed
owner: agent
decided_on: 2026-12-04
source: session:55900739
verify_by: 2026-12-26
verify_how: 只读查新版 ME 线上库 core.ad_action_checks：12-05 之后登记、已到期的核验里，因「前后 7 天内同一对象另有调整」判不了的不超过 1/5；且在投客户（近 7 天有花费）在 core.ad_health_settings 的 target_cpl 都已填。到期核验少于 5 条写「样本不够判不了」
done_on: 2026-12-04
done_ref: commit:28b6a5944
last_checked: 2026-12-28
check_note: 不成：到期 16 条只判出 1 条；因 7 天内连改判不了的 2 条，过线；但近 7 天有花费的 5 家客户里 3 家没填目标成本，没过线
verified_ref: doc:docs/ledger/evidence/2026-12-04-ads-7day-cooldown-and-target-cost-rule--2026-12-28.md
---
PM 2026-12-04 回「开始」，批的是 IMPACT 修复方案第 1 步（只改干活规矩，不改代码）。规矩写在 .claude/skills/me-ads-launch-flow/SKILL.md 铁律 8、9 与开投前清单第 11 条。
起因：新版 ME 线上 119 条广告改后核验 0 条判出结论，主要因同一对象 7 天内连改、结果太少、没设目标成本。

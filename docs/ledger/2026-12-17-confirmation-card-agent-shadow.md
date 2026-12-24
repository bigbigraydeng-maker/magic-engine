---
id: 2026-12-17-confirmation-card-agent-shadow
title: 广告/社媒 Agent 确认卡影子对比：记下 AI 建议与大瑞决定并显示一致率
status: done
owner: agent
decided_on: 2026-12-17
source: issue:4311
verify_how: 合并后任选有 Agent 出卡的测试客户，在确认卡点确认或拒绝，库里 confirmation_card_agent_shadow 多一行；确认卡页显示广告/社媒/合计一致率；相关 vitest 全绿
done_on: 2026-12-17
done_ref: pr:4318
last_checked: 2026-12-24
check_note: 改动单 4318 已合（12-16）。12-24 只读查旧版 ME 库（CrazyContent）、ChinaTravel、新版库，三处都没有 confirmation_card_agent_shadow 这张表，说明表没建或不在这几个库；不能说成不成，需查该表应落在哪个库、迁移是否已执行
---

Issue #4311 / #4310 第 1 条。只读只记，不改 Meta、不改预算。实现：`confirmation_card_agent_shadow` 表 + `src/lib/confirmation-card/agent-shadow/`。
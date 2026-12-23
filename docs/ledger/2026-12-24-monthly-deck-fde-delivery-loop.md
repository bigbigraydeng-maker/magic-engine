---
id: 2026-12-24-monthly-deck-fde-delivery-loop
title: 互动月报交付闭环：每月自动出草稿、FDE 审核微调、客户私密只读链接（PR 2/2）
status: decided
owner: agent
decided_on: 2026-12-24
source: issue:4364
verify_by: 2027-01-05
verify_how: 开关 MONTHLY_DECK_DRAFTS=on 后，看 2027-01-01 起 cron_run_logs 里 monthly-deck-drafts 的 summary.created；FDE 在审核页能打开草稿、发布并读回链接、撤回后链接 404。
---

新增表 monthly_deck_drafts（只增不删）。定时任务每天敲一次，只在新西兰每月 1–5 号、
且开关 MONTHLY_DECK_DRAFTS=on（默认关）时为活跃客户生成上月草稿；只出草稿，不发任何东西。
FDE 在 /dashboard/reports/[clientId]/monthly/deck-review 审核、微调、发布，
链接 /deck/<令牌> 免登录、noindex、可过期可撤回，库里只存令牌的哈希。
上线前置：库表迁移由大瑞亲手合；开开关前先 dry_run 看一遍。

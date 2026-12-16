# 证据 · 2026-12-15-image-post-ai-review · 2026-12-16
fetched_at: 2026-12-16T13:30+13:00
查了什么：AI 审过的图文记录写得对不对、整点任务有没有放行、早报等审条数对不对
数字：① social_plans 里 7 条新审核记录 reviewer_role 都是 ai-agent，都带内容指纹，审核 agent 和出片 agent 不同名，没有一条写成 HUMAN。② daily-plan-auto-publish 12-16 12:20 那轮放行 1 份、13:20 那轮放行 6 份，日子是 12-24 到 01-01，队列状态 READY_NO_PUBLISH（还没到排进 Facebook 的时候）。③ 12-16 07:25 社媒早报写 17 条片等 AI 审，库里 in_review 且不是 asset_only 的正好 17 条（另有 7 条 asset_only 没算进去），图文那 13 份对应 13 条 PLAN_NOT_REVIEWED 跳过
来源/命令：只读 SQL（social_plans、cron_run_logs 的 daily-plan-auto-publish 和 social-line-selftest）
结论：成。第一条 AI 审过的图文要到 12-23 00:20 才会真排进 Facebook，那一步另开卡核

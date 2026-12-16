# 证据 · 2026-12-01-prospect-pool-design-awaiting-pm · 2026-12-13
fetched_at: 2026-12-13T21:37:22+1300（新西兰）
查了什么：PR 4057 状态与试跑记录、开关、PM 回话、线上回执
数字（带样本量、两边取数状态）：PR 4057 已合并（UTC 12-04 07:06）；正文有当场试跑一节，退出码 0；会话 4f56650e 里 PM 本人回合4057、之后回上线；线上任务 prospect-pool-collect 回执 status=disabled（开关没开，13 条里最近一条 UTC 12-12）
来源/命令：gh pr view 4057；读该会话记录中用户消息；Supabase 只读查 cron_run_logs
结论：成，第一步已合并上线且开关默认关

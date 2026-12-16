# 证据 · 2026-12-06-ads-audience-proposal-retry · 2026-12-13
fetched_at: 2026-12-13T21:37:22+1300（新西兰）
查了什么：同一次运行 CTS 行的重问字段
数字（带样本量、两边取数状态）：model_attempts 两次：第 1 次 used、丢 1 条（numbers_why），第 2 次 used、丢 0 条；model_retried=true，model_chosen_attempt=2；delivery=sent，model_status=used
来源/命令：Supabase 只读查 cron_run_logs
结论：成，重问生效并记进回执

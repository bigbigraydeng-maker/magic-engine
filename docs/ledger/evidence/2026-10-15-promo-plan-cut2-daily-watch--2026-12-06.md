# 证据 · 2026-10-15-promo-plan-cut2-daily-watch · 2026-12-06
fetched_at: 2026-12-06T21:35:51+1300
查了什么：推广计划每日自查（promo-plan-daily-watch）在生产库的运行记录，以及这些记录是否变成带 what/how/href 的今日待办条目。
数字（带样本量、两边取数状态）：cron_run_logs 里 job_name=promo-plan-daily-watch 共 44 次，全部 status=completed，首次 2026-10-15 13:51 UTC，最近 2026-12-05 18:10 UTC（=新西兰 12-06 07:10，与 07:10 排期一致）；近 7 天 7 次。最近 3 次每次产出 1 条推广计划发现，含 what、how（取数成功）。
今日待办侧：src/lib/pm-todo/promo-plan-watch-items.ts 读上述回执，每份计划出一条 kind=promo_plan_watch，带 what/how，href=promoPlanHref(clientId)（第 145-152 行），经 manual-items.ts 第 68 行接入今日待办。
来源/命令：Supabase 只读 SQL（项目 CrazyContent）：select status,count(*),min/max(started_at),summary from cron_run_logs where job_name='promo-plan-daily-watch'；代码读自 origin/main 9e8812034。
结论：成。定时任务每天按时跑、后台健康页的数据源有运行记录，且产出的发现会变成带 what/how/href 的待办条目。

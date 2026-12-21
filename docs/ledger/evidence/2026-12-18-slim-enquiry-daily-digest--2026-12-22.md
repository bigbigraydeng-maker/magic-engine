# 证据 · 2026-12-18-slim-enquiry-daily-digest · 2026-12-22
fetched_at: 2026-12-22T09:48+1300
查了什么：改版后每日早报的运行记录和对应代码
数字：cron_run_logs 里 crm-enquiry-daily-digest 2026-12-19、12-20、12-21（UTC 18:00，即新西兰次日 07:00）三次 status=completed、sent=true，但 followups=null；改版前 12-17、12-18 两次 followups 有数。代码里 followups=null 表示读取抛错，信里改为提示「清单没读出来」，不渲染 REPLY FIRST / CALLS TODAY
来源/命令：Supabase 只读查询；src/lib/inngest/functions/crm-enquiry-daily-digest.ts、src/lib/crm/enquiry-daily-render.ts。信件正文本身没读到；报错原因没查到（需看服务器日志里「读今天要跟的人失败」那行）
结论：不成，判据要求正文有两张清单，代码与回执表明连续三天没有

# 证据 · 2026-12-04-cts-google-ads-daily-patrol-task · 2026-12-13
fetched_at: 2026-12-13T21:37:22+1300（新西兰）
查了什么：本机任务 cts-google-ads-daily 的运行记录、daily.csv、12-07 周报消息与英文版报告
数字（带样本量、两边取数状态）：12-05 新西兰早上那次（UTC 12-04 20:59）failed，原因：账号周用量用完；12-04 的三行是 12-06 用相减法补记的。12-06 起的运行记录全部 succeeded（最近一次 12-13 早上）。12-07 上午周报消息和英文版存档消息都在发件记录里，reports/ 里有英文东航版。三项判据中第一项不满足
来源/命令：scheduled-tasks list_task_runs；本机任务目录 reports/；Telegram outbox 记录
结论：不成（按判据三样缺一）：12-05 早上那次没跑成；任务本身之后每天在跑

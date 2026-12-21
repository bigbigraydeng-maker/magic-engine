---
id: 2026-12-22-cts-morning-email-followups-crash-fixed
title: CTS 销售早报 12-20 起缺「要回复、要打电话」清单：点过链接的客人让名单计算崩了，已修，12-23 看早报是否带清单
status: decided
owner: agent
decided_on: 2026-12-22
source: session:96dc6edf
verify_by: 2026-12-23
verify_how: 12-23 读 cron_run_logs 里 crm-enquiry-daily-digest 当天 CTS 那条，followups 不是 null（有 reply_first、first_call 等数）；是 null 就是没修好，先看当天运行日志里「读今天要跟的人失败」那行。
---
原因：12-19 改版早报后，给点过链接的客人塞了不完整的网站浏览记录，名单计算遇到就崩，早报只好不带清单（12-20、12-21、12-22 三封）。
修法：补全那条记录的形状；用 12-22 真实数据本机跑通（回复 86、首呼 14、二呼 2、点链接 49，是 12-22 上午的数）。

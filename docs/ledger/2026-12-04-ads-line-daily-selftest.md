---
id: 2026-12-04-ads-line-daily-selftest
title: 广告线每天自测——每天早上拿演示旅行社走一遍六站，给 PM 的 Telegram 推一行「通了几站、断在哪」
status: done
owner: agent
decided_on: 2026-12-04
done_on: 2026-12-05
done_ref: pr:4083
source: session:9ff586fa
verify_by: 2026-12-07
verify_how: 改动单 4083 已于 2026-12-05 合并；先查部署上线没有（部署后启动时自动登记 Inngest 函数，不用人去后台 Sync；登记失败 Render 日志会有 inngest boot sync failed），没上线只盖章写原因、不判不成；上线后看第一个新西兰 07:15——cron_run_logs 里 ads-line-selftest 当天有一行 completed，summary.line 是「自测：6 站通了 2 站，断在第 3 站「决定」」、delivery 是 sent、cleanup.ok 是 true，且演示旅行社在三张广告数据表里 0 行；PM 当天 08:00 前在 Telegram 收到同一行才算成
---
考卷 docs/specs/2026-12-04-ads-line-six-station-exam.md；代码 src/lib/ads-line-selftest/ 与 src/lib/inngest/functions/ads-line-selftest.ts。
只对演示旅行社跑，假数据每轮删掉；不调广告平台、不外发客户。
推送要服务器上有 ADS_ALERT_OPS_CHAT_IDS（#4017 定的设置名）；没有时回执写明缺什么、去哪填，运行记录记失败（delivery 不会是 sent，判不成）。
后续事项（第 3–6 站接线、假执行器、效果结论压缩时间、#4017 合并后去掉重复读取）写在考卷文末。

---
id: 2026-12-04-ads-line-daily-selftest
title: 广告线每天自测——每天早上拿演示旅行社走一遍六站，给 PM 的 Telegram 推一行「通了几站、断在哪」
status: decided
owner: agent
decided_on: 2026-12-04
source: doc:docs/specs/2026-12-04-ads-line-six-station-exam.md
verify_by: 2026-12-07
verify_how: 先查这张改动单合并没有、部署后 Inngest 重新 Sync 了没有，没做完只盖章写原因、不判不成；做完后看部署后第一个新西兰 07:15——cron_run_logs 里 ads-line-selftest 当天有一行 completed，summary.line 是「自测：6 站通了 2 站，断在第 3 站「决定」」、delivery 是 sent、cleanup.ok 是 true，且演示旅行社在三张广告数据表里 0 行；PM 当天 08:00 前在 Telegram 收到同一行才算成
---
考卷 docs/specs/2026-12-04-ads-line-six-station-exam.md；代码 src/lib/ads-line-selftest/ 与 src/lib/inngest/functions/ads-line-selftest.ts。
只对演示旅行社跑，假数据每轮删掉；不调广告平台、不外发客户。
推送要服务器上有 ADS_ALERT_OPS_CHAT_IDS（#4017 定的设置名）；没有时回执写明缺什么、去哪填，运行记录记失败。
后续事项（第 3–6 站接线、假执行器、效果结论压缩时间、#4017 合并后去掉重复读取）写在考卷文末。

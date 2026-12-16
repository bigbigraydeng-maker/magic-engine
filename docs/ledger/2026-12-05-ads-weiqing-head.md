---
id: 2026-12-05-ads-weiqing-head
title: 卫青主脑——每天新西兰 07:40 看 CTS 当月目标进度，从巡察发现里排今天最值得做的 1~3 件推 PM 的 Telegram，只提议不动手；自测从「断在第 3 站」走到「断在第 4 站」
status: decided
owner: agent
decided_on: 2026-12-05
source: session:cf5c4a6c
verify_by: 2026-12-08
verify_how: 先查改动单合并、部署上线没有；没上线只盖章写原因、不判不成。上线后看第一个新西兰 07:40——cron_run_logs 里 ads-weiqing-head 当天有一行 summary.trigger 是 cron、summary.dry_run 是 false（手动试跑和演练的行不算），summary.clients 里 CTS 那份 execution 是 proposal_only_not_executed、rank.method 是 model（是 fallback 要看 fallbackReason 写了什么）、delivery 是 sent，PM 当天 08:00 前在 Telegram 收到「卫青早报 · CTS」；同一天 ads-weiqing-head-exam 有一行，07:15 自测那一行是「自测：6 站通了 3 站，断在第 4 站「动手」」。都对才算成。delivery 是 no_chat_ids、自测停在「断在第 2 站「告诉 PM」」= 服务器上 ADS_ALERT_OPS_CHAT_IDS 还没填（12-05 07:15 自测就是这样），这时另看自测那行 summary 里第 3 站 evidence.raw_status 是 pass、第 4 站 raw_status 是 break，主脑本身算通，判「等名单」不判失败，第一步是请 PM 在 Render 填名单
---
设计 docs/specs/2026-12-05-ads-weiqing-head-v1.md；代码 src/lib/ads-strategy/agents/weiqing-head/ 与 src/lib/inngest/functions/ads-weiqing-head.ts。
只提议：不向内核提交、不调广告平台、不改目标卡和任何开关；决定记录在 cron_run_logs.summary，没有新表。模型 Haiku 5.5 只排先后，数全由程序算，失败走固定规则并在消息里明说。
每个合格客人的目标成本 PM 还没定，消息里照实写「还没定」；定了以后改 weiqing-head/client-config.ts 一行。
12-05 新西兰 07:15 自测第一次线上跑，推送是 no_chat_ids（服务器上没填 ADS_ALERT_OPS_CHAT_IDS），那一行停在「通了 1 站，断在第 2 站「告诉 PM」」；主脑用的是同一份名单，名单不填它也推不出去。
合并后 2026-12-04-ads-line-daily-selftest 那张卡判据里的预期一行（通了 2 站，断在第 3 站）会变成「通了 3 站，断在第 4 站」，夜巡核那张卡时要按合并日期分开看。

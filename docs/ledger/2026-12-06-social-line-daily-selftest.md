---
id: 2026-12-06-social-line-daily-selftest
title: 社媒线每天自测 + 四平台体检——每天早上按真实记录走一遍六站、体检四个平台，给 PM 的 Telegram 推一行「通了几站、断在哪、四个平台各自怎样」
status: verified
owner: agent
decided_on: 2026-12-06
source: session:2567514d
verify_by: 2026-12-08
verify_how: 先查这张改动单合并、部署没有，没做完只盖章写原因、不判不成；做完后看部署后第一个新西兰 07:25——cron_run_logs 里 job_name = social-line-selftest 当天有一行 completed，summary.line 以「社媒自测：」开头、写了「6 站」和四个平台各一个短词，summary.delivery 是 sent，summary.by_design.read_only 是 true，每个平台 basis 是 system_records_only；PM 当天 08:00 前在 Telegram 收到同一行才算成。没有这一行先查 Render 日志有没有 inngest boot sync failed；记了 failed 先看 error_message（写 no_chat_ids 就是服务器上 ADS_ALERT_OPS_CHAT_IDS 没填）
done_on: 2026-12-06
done_ref: pr:4098
last_checked: 2026-12-11
check_note: 12-07 起每天 07:25 跑完并记 sent；同一推送通道 PM 回过话，社媒那行没单独问他
verified_ref: doc:docs/ledger/evidence/2026-12-06-social-line-daily-selftest--2026-12-11.md
---
考卷 docs/specs/2026-12-06-social-line-six-station-exam.md；代码 src/lib/social-line-selftest/ 与 src/lib/inngest/functions/social-line-selftest.ts。
只读 ME 自己的库：不发布、不调平台接口、不读授权内容、不给客户发东西；唯一的写是自己那一行运行记录。
四平台结论只按系统记录判，没去平台那头实测。推送名单跟广告线自测共用 ADS_ALERT_OPS_CHAT_IDS，没有新设置项。
后续事项（两条线自测抽共用骨架、Story 没有读回、YouTube 公开只演练、平台实测第二刀等）写在考卷文末。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-06-social-line-daily-selftest--carry-to-new-me.md

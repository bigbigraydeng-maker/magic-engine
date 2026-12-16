---
id: 2026-12-07-social-steward-first-runs
title: 社媒总管每天一条消息、周卡片自动补传私享版、本机按时挂纪录片——上线后第一次自己跑成
status: decided
owner: agent
decided_on: 2026-12-07
source: session:2567514d
verify_by: 2026-12-10
verify_how: 三件都看到才算成。①cron_run_logs 里 job_name=social-line-selftest 在 12-10 07:25（新西兰）那行 status=completed，summary.steward 非空、summary.line_sent 第一行以「社媒总管｜」开头，且 PM 的 Telegram 当天只收到这一条社媒消息；②同表 job_name=youtube-auto-stage 在 12-10 06:50 那行 status=completed（排了几条都算，0 条也算，回执里写了原因）；③本机定时任务 cts-youtube-documentary-link（照仓库 skill youtube-documentary-link-window 做，回执在 ~/.claude/link-window-receipts/<日期>.txt）12-09 20:30 或 12-10 08:30 那次运行结果是「清单空、正常结束」或「挂好 N 条」，没有「Chrome 没连」。12-10 前改动单还没合 → 只盖章写「还没合，没法跑」，不翻 failed。
---
改动单 PR 4111（https://github.com/bigbigraydeng-maker/magic-engine/pull/4111）；设计说明 docs/specs/2026-12-07-social-steward-and-documentary-link-window.md。
为什么是 12-10：PM 12-11 第一次在周卡上点公开，前一天要确认三件都在自己跑。
按 §11：频率 高 / IMPACT 高 / 收入 中 → P0。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-07-social-steward-first-runs--carry-to-new-me.md

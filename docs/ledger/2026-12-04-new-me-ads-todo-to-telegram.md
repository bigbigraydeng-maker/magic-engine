---
id: 2026-12-04-new-me-ads-todo-to-telegram
title: 广告和社媒 agent 改走新版 ME（第 1–3 步）：规矩补新版走法、发布流程技能分两版、本机删 6 个过期任务、新建「新版 ME 广告有事才推 Telegram」
status: verified
owner: agent
decided_on: 2026-12-04
source: session:55900739
verify_by: 2026-12-11
verify_how: 看本机定时任务 new-me-ads-todo-to-telegram 这 7 天的运行记录：每天两次都跑成（失败不超过 2 次）；至少一次在新版 ME 出现欠费、执行失败或等确认时推了 Telegram，且同一件事没重复推；对照新版 ME 的通知中心，推送里没漏掉「执行失败」类
done_on: 2026-12-04
done_ref: commit:bb66040d5
last_checked: 2026-12-11
check_note: 15 次跑成 13 次，有事推了且不重复，执行失败类无漏；CYHB 12-05 一条等确认没见推
verified_ref: doc:docs/ledger/evidence/2026-12-04-new-me-ads-todo-to-telegram--2026-12-11.md
---
PM 2026-12-04 回「做 1-3」，依据文档「广告 agent 与社媒 agent 怎么跟新版 ME 配合 · 排查与分工方案 v0.1」。做了：记忆里两条「广告走 ME」规矩补上新版客户的走法，新增「客户在哪一版」清单；技能 me-ads-launch-flow 加「先看客户在哪一版」一节并去掉 Graph 直建；本机删掉 6 个已过期的广告/社媒定时任务；新建定时任务 new-me-ads-todo-to-telegram（每天 9:20、15:20，只读，有新事项才推）。
同时定下：PM 在 Claude 窗口里批 = 在 ME 里批，窗口代记原话并代点确认。

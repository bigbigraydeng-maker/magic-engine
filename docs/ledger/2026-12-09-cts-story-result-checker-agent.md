---
id: 2026-12-09-cts-story-result-checker-agent
title: CTS Story 核查员：本机定时任务，每个 Story 时点后独立核查有没有真发出、发的是不是那张图；有问题就点「停」并 Telegram 告诉 PM
status: decided
owner: agent
decided_on: 2026-12-09
source: session:2567514d
verify_by: 2026-12-12
verify_how: 看三件事。①本机定时任务 cts-story-result-checker 存在且开着，它的 log.md 在 12-09 到 12-11 每天 08:45 / 13:45 / 20:45（新西兰时间，各在 Story 时点 08:30 / 13:00 / 20:00 之后）都有一行：查了几条、几条正常、问题、是否停包、是否发 Telegram。②有已授权并到点的 Story 时，那一行「查了几条」大于 0；跟库里 story_items 同时段 SENT 的条数对得上。③它只读库、只点过「停」，从没点过「授权这一周」，没改别的东西。三件都对才 verified。
---
PM 2026-12-08 11:00（UTC）原话：「撤掉人工授权这一步，只需要加派 agent 去 check 结果」。授权改成系统自动（卡 2026-12-09-cts-story-auto-authorize），事后核结果交给这个独立角色，跟发 Story 的程序不是同一个。
它做什么：每个时点后读库里最近到点、已授权的 CTS Story，到 Facebook 核对是否真发出、图对不对、有没有报错；有问题就在 ME 后台点那一周的「停」（还没发的都不发），并用 Telegram 告诉 PM，等 PM 回「恢复 Story」。
由统筹窗口在本机建好并已打开（任务说明和 log.md 在本机 ~/.claude/scheduled-tasks/cts-story-result-checker/），不在代码仓库里；12-09 00:05 手动跑过一次，那时还没有已授权到点的条目，查 0 条。措辞以统筹窗口为准。
按 §11：频率 高 / IMPACT 高（Check 段：发出去的对不对）/ 收入 中 → P0。

---
id: 2026-12-06-cts-google-ads-daily-act-within-frame
title: CTS 谷歌广告每日巡检从「只报警」升级成「框内当场处理 + 读回 + Telegram 告知 + 回撤即降级」
status: decided
owner: agent
decided_on: 2026-12-06
source: session:ff67b7b1
verify_by: 2026-12-08
verify_how: 本机定时任务 cts-google-ads-daily 的运行记录里 12-07 和 12-08 两次都成功；state.json 的 last_run 是当天、dry_run_once 是 false；reports/daily.csv 有 12-06、12-07 两天三个系列各一行；有动作的那天 state.json actions 里每条都有改前、改后、undo，并且改动日志里有对应编号那一行、谷歌后台读得到改后的值；推过的 Telegram 带编号。没跑或失败先看运行记录的报错（常见是 Chrome 没连上或用量用完）
---
PM 12-06 说只靠日历提醒没用，要能预警并干预。没有新建 agent，只给原有每日巡检加了动手权：白花钱的搜索词加排除、长期零询价的关键词暂停、过期广告暂停，只减不加钱，每次最多 3 个动作。
每个动作读回后记改动日志、推 Telegram 带编号；PM 回「撤」第二天改回并把那类规则降成只报。加钱、开新系列、付款仍只报给 PM。

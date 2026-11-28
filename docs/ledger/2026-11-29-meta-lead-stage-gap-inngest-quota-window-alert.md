---
id: 2026-11-29-meta-lead-stage-gap-inngest-quota-window-alert
title: CTS 线索进展回报 Meta 停了 8 天（11-16~11-23）是 Inngest 免费额度用完；11-15、11-16 两天约 27 条表单线索的第一档永远报不回去；今日待办加一条「回报停了、哪天开始丢」放进 PM 要拍板那栏
status: decided
owner: agent
decided_on: 2026-11-29
source: session:9108cc44
verify_by: 2026-12-01
verify_how: 合并上线后的第一个工作日，今日待办里不应出现「线索进展报回 Meta 的每日任务没开跑」（任务那天照常跑 = 不误报）；cron_run_logs 里 pm-daily-todo 那天 completed。下一次真停跑时，第二天早上的待办「要你拍板」栏应出现这条并写出截止日
---
根因：Inngest 免费额度 11-15 14:20（新西兰）用满，PM 11-16 选不升级（见卡 2026-11-16-inngest-quota-relief-direct-fallback），这个任务没挪到 Render，11-24 早上 6 点才恢复。通用「该跑没跑」检查报了，但进的是开发栏，指引还是「点 Sync」。
丢了什么：只丢第一档 Initial Lead（按线索编号 29 条里 27 条没报）。停跑期间没有员工标「已报价」、没有收定金，后两档没丢。这些客人之后被标已报价，照常按真实时间报。
不补发：Meta 只收 7 天内、且晚于线索生成的事件；补发只能把事件时间改成今天，等于报假时间，PM 没批前不做。
做法：src/lib/pm-todo/ad-signal-window-items.ts，只读 cron_run_logs；用真实运行记录回放，11-16 早上 8 点起每个工作日都会报，截止日写 11/22 05:00。

---
id: 2026-12-15-reel-fact-check-you-cruise-false-block
title: 12-16 18:00 那条短视频被系统误拦——文案写「you cruise the Yangtze」，核对规则把「you cruise」当成一艘游轮的名字
status: decided
owner: agent
decided_on: 2026-12-15
source: session:2567514d
verify_by: 2026-12-16
verify_how: 12-16 18:30 后未登录打开工单 ac236b77 那条 Facebook Reel，看得到就是成。18:00 前先看 cron_run_logs 里 reel-scheduled-go-public 最近一轮的 summary.standing.results，这条不再是 blocked。真的船名写错仍要被拦，要有测试证明。
---
证据：12-15 00:02 起每小时都被拦，原因写「游轮：you cruise」；用系统自己的识别代码读那段文案，认出来的船名就是 you。规则在 src/lib/social/weekly-loop/fact-claims-en.ts 的 CRUISE_STOPLIST，没有 you、we、then 这类词。
后面 12-17、12-24 两条带团期的文案也试读了，没有这个误认。
同时漏的一处：片在自动放行前被拦，只写在运行记录里，社媒总管的归 AI 清单和今日待办都不会出现。
谁修、什么时候修：已报统筹 169，12-15 等它回话。
按 §11：频率 中 / IMPACT 高（当天会没有短视频）/ 收入 中 → P2；有限时，12-16 18:00 前要解决。

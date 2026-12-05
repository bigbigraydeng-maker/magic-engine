---
id: 2026-12-04-cts-rules-countdown-thankyou-autodraft
title: CTS 规矩第 4 件：出发前每月倒计时信、回来后感谢信自动起草好，员工点放行才发（PM 12-04「排期开发」）
status: decided
owner: agent
decided_on: 2026-12-04
source: session:96dc6edf
verify_by: 2026-12-16
verify_how: 12-16 查：①本月该收倒计时信的已订客人都有一封起草好的信等放行（巡检 E 条为 0 或只剩没放行的）；②回来超过 7 天的客人都有感谢信草稿（巡检 F 条为 0 或只剩没放行的）；③没有一封是没人点就发出去的。不成先看起草任务的运行记录。
---
排期：第 3 件上线后开工，12-11 前上线并当场试跑一次（只起草不发）。
复用 ME 已有的倒计时信计划（src/lib/messaging/letters）；发信仍走原来的放行和 7 天 2 封检查。

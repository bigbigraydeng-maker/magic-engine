---
id: 2026-12-14-daily-health-report-repeat-noise
title: 每日健康播报反复出现的几项：报法写错的改掉，真毛病（日志清理超时、CTS 网站体检被部署打断、挂掉的新闻源、竞品抓取天天被预算闸拒）修掉
status: done
owner: agent
decided_on: 2026-12-14
done_on: 2026-12-14
done_ref: doc:docs/agents/raybot.md
source: session:local_05cdc140
verify_by: 2026-12-16
verify_how: 只读查生产 cron_run_logs 12-15、12-16 两天。①cron-run-logs-cleanup 两天都是 completed。②market-intel-daily 为 completed（不再带 VentureBeat）。③cms-connection-retest 为 completed，summary.misconfigured=1。④site-audit-cron 为 completed，除非当天真有新失败。⑤查日志库 postgres_logs 里 12-14 17:00 UTC 之后没有新的 fx_stale。⑥PM 12-15、12-16 收到的播报里不再出现 raybot.md「不用报」那几类。前五样对且第六样对才 verified；第六样不对就把那段话再发一次 Grok。
---
逐项结论（12-14 只读查生产库）：
1. fx_stale：CTS 竞品抓取的汇率记录停在 09-08，预算闸每天拒。竞品监控本来就是停着的，改成汇率过期就不派活；要重开就更新汇率。
2. WordPress 通道：CTS 名下那条填的是 Oztop 的网站（05-25 建）。系统一直不碰它。改成不再算当天失败。删掉这条属于改生产数据，等 PM 点头。网站体检那条是旧失败被天天重数，改成只数新的。
3. 市场情报：VentureBeat AI 连续 101 天 429，从清单里拿掉。
4. 短视频人脸被拦 10 次：最后一次在 12-13 09:02（新西兰时间），CTS 的人脸检查当天晚上已关，之后 29 轮无失败。不用改。
5. 日志清理超时：20 天里失败 7 次，空记录扫描每天从头扫全表。改成只回看 7 天窗口。
6. 「放弃记录」：部署重启打断，时间跟合并时间对得上，下一轮补上。只改播报规则。
7. Facebook 过期：误报，见 2026-12-05-cts-meta-page-authorization-expiry-check。
另外：CTS 每周网站体检 12-06、12-13 两周都被部署打断，加了被打断后自动重跑一次。12-13 那一次在本改动上线前就会记失败，要到 12-20 那一轮才看得出效果。
「声誉和关键词快照 12-07 后没更新」：每周一任务，写的时候还没到点。
爆款、竞品、潜客以外没改任何客户数据。改动单 #3798（台账夜巡 20261111）内容已过时，12-14 关闭。
按 §11：频率 高 / IMPACT 高（错误信号）/ 收入 中 → P1。

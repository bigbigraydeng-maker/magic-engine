---
id: 2026-12-14-daily-health-report-repeat-noise
title: 每日健康播报反复出现的几项：报法写错的改掉，真毛病（日志清理超时、CTS 网站体检被部署打断、挂掉的新闻源、竞品抓取天天被预算闸拒）修掉
status: done
owner: agent
decided_on: 2026-12-14
done_on: 2026-12-14
done_ref: doc:docs/agents/raybot.md
source: session:8afea2af
verify_by: 2026-12-16
verify_how: 只读查生产 cron_run_logs 12-15、12-16 两天。①cron-run-logs-cleanup 两天都是 completed。②market-intel-daily 为 completed（不再带 VentureBeat）。③cms-connection-retest 为 completed，summary.misconfigured=1。④site-audit-cron 为 completed，除非当天真有新失败。⑤查日志库 postgres_logs 里 12-14 17:00 UTC 之后没有新的 fx_stale。⑥PM 12-15、12-16 收到的播报里不再出现 raybot.md「不用报」那几类。前五样对且第六样对才 verified；第六样不对就把那段话再发一次 Grok。
last_checked: 2026-12-16
check_note: 只读查了 Supabase 连接器能看到的 5 个库（ChinaTravel、rh-control-room、CrazyContent、magic-engine-platform-prod、magic-network），都没有 cron_run_logs 表，生产运行记录读不到，判不了（不是不成）；第①至⑥项均未核
---
逐项结论见 docs/ledger/notes/2026-12-14-daily-health-report-repeat-noise--findings.md。
等 PM 点头：删掉 CTS 名下那条填成别家网站的 WordPress 通道（改生产数据）。
12-13 被部署打断的那次 CTS 网站体检赶在本改动前记失败，自动重跑从 12-20 那一轮起才看得出效果。

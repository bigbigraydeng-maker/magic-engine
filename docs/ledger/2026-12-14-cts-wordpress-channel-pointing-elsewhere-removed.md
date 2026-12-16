---
id: 2026-12-14-cts-wordpress-channel-pointing-elsewhere-removed
title: 删掉 CTS 名下那条填成别家客户网站的 WordPress 通道
status: done
owner: agent
decided_on: 2026-12-14
done_on: 2026-12-14
done_ref: doc:docs/ledger/notes/2026-12-14-daily-health-report-repeat-noise--findings.md
source: session:8afea2af
verify_by: 2026-12-16
verify_how: 只读查生产 cron_run_logs 里 12-15、12-16 的 cms-connection-retest，应为 completed 且 summary.misconfigured=0；cms_connections 里 CTS 名下只剩 github 那一条。本卡替代 2026-12-14-daily-health-report-repeat-noise 验法第③项里的 misconfigured=1。
last_checked: 2026-12-16
check_note: 只读查了 Supabase 连接器能看到的 5 个库（ChinaTravel、rh-control-room、CrazyContent、magic-engine-platform-prod、magic-network），都没有 cron_run_logs 表，生产运行记录读不到，判不了（不是不成）；cms_connections 也未读到
---
PM 12-14 回「删掉」后删除一行并读回；对方客户自己的通道未动。
删前备份（不含密钥字段）存本机私密目录，不进仓库。

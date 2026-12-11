# 证据 · 2026-12-08-cts-google-ads-linked-under-mcc · 2026-12-11
fetched_at: 2026-12-11T21:35:13+1300
查了什么：老版 ME 库（只读）CTS 的谷歌广告回流指标和每日拉数运行记录。
数字：flywheel_metrics source=google_ads_pullback，12-08、12-09、12-10 各 7 行，键全部以 ads.google 开头。cron_run_logs google-data-pullback-daily：12-08、12-09、12-10 UTC 17:00 三次 completed，google_ads_synced=1；挂接前 12-07 那次是 failed（403 权限）。
来源/命令：select flywheel_metrics / cron_run_logs。
结论：成。挂接后自动拉数已连续三天写进库。

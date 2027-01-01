# 证据 · 2026-12-29-monthly-report-ray-reviews-first · 2027-01-01
fetched_at: 2027-01-01T21:45+13:00
查了什么：12 月那期月报发给了谁。
数字：core.monthly_reports 12 月期共 2 份，sent_at 有值的 2 份：Verano（卡上已排除），以及灰度新客户试跑号（内部测试账户，不是真实客户）。两份收件人各 1 个，都是 Magic Engine 自己域名的邮箱。monthly_report_settings 13 行，开着的 0 行。12-30 以来月报任务 1 个、已完成，没有待跑的。
来源/命令：新版 ME 生产库只读查询（core.monthly_reports、core.monthly_report_settings、core.jobs）
结论：成。没有任何真实客户收到。判定口径说明：卡上写的是「Verano 和演示公司」，灰度试跑号按内部测试账户归入演示类，它确实有 sent_at。

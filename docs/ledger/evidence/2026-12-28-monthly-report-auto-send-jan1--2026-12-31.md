# 证据 · 2026-12-28-monthly-report-auto-send-jan1 · 2026-12-31
fetched_at: 2026-12-31T21:34+1300
查了什么：PM 答复是「先给我看」，核关掉动作是否仍生效、1 月 1 日会不会发给真实客户。
数字：monthly_report_settings 13 行全部关闭；core.monthly_reports 12 月 0 份；12 月以来 monthly_report.run 任务 0 个。按 jobs.py 的挑选条件（在服、有客户账号、没有关闭记录），明早会发的只剩 3 家：两家演示公司和一家灰度试跑号，客户账号邮箱全是内部或演示地址。
来源/命令：新版 ME 生产库只读查询；magic-engine-platform origin/main app/monthly_report/jobs.py
结论：成。另：没有设置行的客户默认仍是自动发，这些客户以后一旦开了客户账号，会在下月初收到月报。

---
id: 2026-12-28-monthly-report-auto-send-jan1
title: 新版 ME 月报 1 月 1 日早 8 点会自动发给客户，等 Ray 定要不要先看
status: verified
owner: pm
decided_on: 2026-12-28
source: session:3e6786d1
verify_by: 2026-12-31
verify_how: 问到 Ray 的答复。要先看：逐家关掉月报自动发送并读回；照发：1 月 1 日 9 点后只读 core.monthly_reports 里 12 月那期，列出发给了哪几家、有没有失败。
done_on: 2026-12-29
done_ref: doc:docs/ledger/notes/2026-12-29-monthly-report-auto-send-off.md
last_checked: 2026-12-31
check_note: 13 家仍关着、无 12 月月报任务，明早只会发给演示和内部号；注意新开客户账号的客户默认仍自动发，下次 2 月 1 日
verified_ref: doc:docs/ledger/evidence/2026-12-28-monthly-report-auto-send-jan1--2026-12-31.md
---
程序是 app/monthly_report/jobs.py，每月 1 日自动发，没有人工审核，9 月起一直这样。
ChinaExpress 和 AIFC Academy 这次是第一封。

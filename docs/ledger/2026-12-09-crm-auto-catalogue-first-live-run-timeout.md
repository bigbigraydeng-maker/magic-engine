---
id: 2026-12-09-crm-auto-catalogue-first-live-run-timeout
title: CTS 自动目录信第一次真发超时，改成每封信单独一步；开关先改回演练，合并后再请 PM 重开
status: done
owner: agent
decided_on: 2026-12-09
source: pr:4159
verify_by: 2026-12-16
verify_how: 4159 合并部署后，CTS auto_catalogue.mode 改回 live，下一次整点 :20 的运行记录 cron_run_logs(job_name='crm-auto-catalogue') status=completed、unknown=0、half=0；Inngest 运行里能看到 plan- 和逐封 send- 步骤；crm_email_send_receipts 系统发信每位客人目录只有一封。
done_on: 2026-12-13
done_ref: pr:4159
last_checked: 2026-12-16
check_note: 12-13 已核首轮；只读查了 Supabase 连接器能看到的 5 个库（ChinaTravel、rh-control-room、CrazyContent、magic-engine-platform-prod、magic-network），都没有 cron_run_logs 表，生产运行记录读不到，判不了（不是不成），12-16 之后的运行未再核
---
2026-12-09 09:20 NZ 第一次真发：30 封信放在同一步里，运行到约 2 分钟时网站前端报 524，运行记录写成 failed，但服务器继续往下发。
- 只读核对（09:29 NZ）：23 位客人各收到一封。已订团、别联系、退订、同名已订团、员工已用 Outlook 发过、7 天超过 2 封、目录重复，这几项都是 0；23 位都挂上了 AI 跟进。
- 止损：09:2x 把 mode 改回 dry_run，属于可逆操作。服务器上还在跑的那次只会发完 PM 批过的那 30 位。
- 修法：4159 改成先用一步做计划，每封信再各占一步。
- 重开要等 4159 合并部署完，再请 PM 回话。

---
id: 2026-12-11-cts-welcome-letter-no-tour-list-48h-catalogue
title: CTS 新客人改成「先欢迎信（不带团清单）、48 小时没人打再自动发目录」：每天早上那封欢迎信去掉团清单，没人打的等待从 3 天改成 2 天
status: decided
owner: agent
decided_on: 2026-12-11
source: pr:PRNUM
verify_by: 2026-12-12
verify_how: 12-12 上午在 Mailchimp 活动列表看当天 8 点左右发出的 auto_e1_batch 批次（没有新 Facebook 客人就没有批次，顺延到有的那天）：标题是 Welcome from Baker at CTS Tours，正文没有 Departures coming up 一段、没有 NZ$ 价格、有 may give you a call 那句。再只读查 CTS 的 auto_catalogue 设置 never_called_days 仍是 2，当天自动目录运行记录 completed、发错人各项为 0。
---
PM 2026-12-11：表单进来先发欢迎信、不放目录；留 48 小时，员工打了就走电话后的线，没人打就自动发目录（汇总窗口转述原话；开关和改信由 PM 本人在 76 号窗口回「开」「改软」「保留信，去掉…」）。
- 没人打就发目录：CTS 的 never_called_days 从 3 改成 2，12-11 已改并读回。
- 欢迎信不另开一条路：改的是每天早上 8 点那封现有欢迎信的底稿（Mailchimp），去掉 6 个团的日期价格和引导句，加一句「这两天可能来电」，标题和预览文字同步改；其余版式不动。
- ME 自己的欢迎信真发还没做完，没有打开；后台模板 auto-welcome 存了第 2、3 版，都是停用。
- 细节、旧版在哪、搬到新版要带走什么，见 docs/ledger/notes/2026-12-11-cts-welcome-letter-no-tour-list-48h-catalogue.md。

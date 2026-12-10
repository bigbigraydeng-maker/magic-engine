---
id: 2026-12-09-crm-auto-catalogue-audit-day7
title: CTS 自动发目录信开真发，上线第 7 天由审核任务查六项，积压客人每天分批放进来
status: decided
owner: agent
decided_on: 2026-12-09
source: pr:4144
verify_by: 2026-12-16
verify_how: 看本机定时任务 cts-auto-catalogue-audit-day7 在 12-16 09:30 推到 Telegram 的六项数字。发错人（已订团、别联系、退订、同名已订团、员工已用 Outlook 发过）为 0，一周收信超过 2 封为 0，就算通过；有一项不是 0 算失败，先把 CTS 的 auto_catalogue.mode 改回 dry_run，再问 PM。没收到 Telegram 消息，就去看任务运行记录。
---
PM 2026-12-09 本人在 76 号窗口回「今天就可以开始」「含这 30 人」「另外更早的客户也需要安排」。
- 19:47 UTC 把 CTS 的 auto_catalogue.mode 改成 live。since 仍是 2026-12-01T11:00Z（含演练选中的 30 位），catalogue_asked_to_ai 为 true。第一次真发在 09:20 NZ。
- 审核 agent：技能文件放在本机 ~/.claude/skills/cts-auto-catalogue-audit/（只读，查六项，推 Telegram，发现发错人只建议关开关）。一次性定时任务 cts-auto-catalogue-audit-day7 定在 12-16 09:30，开关当天已先手动跑了一次演练。日历 12-16 提醒 PM 看结果。
- 积压客人：每天定时任务 cts-auto-catalogue-backlog-step，每天 13:10 NZ 跑。排队清空、当天不满 30 封时，就把 since 往前挪 7 天，最早挪到 2026-10-13（名单只看 60 天内的询价）。有异常（结果不明、半发、批次停下）就不挪，并推 Telegram。每天仍最多 30 封，7 天 2 封等发信检查一条不变。
- 还没问 PM：审核只做这一次，还是每周做一次。12-16 看完结果后再问。

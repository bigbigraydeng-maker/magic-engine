---
id: 2026-12-11-cts-crm-pipeline-weekly-judge
title: CTS CRM 漏斗定了六栏流程，每周一由判卷任务按达标线判每一环，每天轻检查发错人和自动任务
status: decided
owner: agent
decided_on: 2026-12-11
source: pr:4186
verify_by: 2026-12-14
verify_how: 12-14 周一上午看 Ray 收件箱（~/Dropbox/Ray收件箱/2026-12-14.md）里有没有一份「CTS CRM 漏斗判卷」，逐环有数、有上周对比、有达标结论、点了最大漏点；~/Dropbox/Ray收件箱/CTS-CRM判卷/ 下有当天存档。没有就看本机定时任务 cts-crm-pipeline-judge-weekly 的运行记录。
---
PM 2026-12-11 在 76 号窗口：流程「我没有问题」，「但是实际运行的结果需要监控和判定」，随后回「做」。
- 定下六栏：新线索 → 有效线索 → 人工 / AI 跟进 → 待报价 → 已报价，每栏有负责人和时限，超时系统接手。
- 第一刀已做：本机判卷技能 cts-crm-pipeline-judge，每周一判卷、每天轻检查，结果写 Ray 收件箱；建好当天各试跑一次。
- 第二刀没做：状态自动挪、判有效线索、待报价一栏、超时接手、六栏看板；开工前先给 PM 一页说明。
- 底数、达标线、搬到新版要带走什么，见 docs/ledger/notes/2026-12-11-cts-crm-pipeline-weekly-judge.md。

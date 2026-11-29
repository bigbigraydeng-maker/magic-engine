---
id: 2026-11-29-email-assistant-v1-local-task
title: 邮件助理第一版：每天三次查信、起草回复、大活出任务卡
status: done
owner: agent
decided_on: 2026-11-29
source: session:468f2711
verify_by: 2026-12-04
verify_how: 看本机任务 email-assistant 近 5 天运行记录与草稿；每天 3 次成功、草稿无内部备注、无任何自动发信、PM 认为比旧版好用才算成
---
PM 回「开始」批准。用本机定时任务加现成邮箱连接，不改 ME 产品代码。
发信、上线、花钱永远不自动。旧云端收件箱分诊任务停用（可重新打开回退）。
任务说明在本机 `~/.claude/scheduled-tasks/email-assistant/SKILL.md`，状态在 `~/.claude/email-assistant/`。
无人值守的运行按应用规则不能自己开新窗口，大活只能出任务卡等人点。
试跑核对（11-29 晚，运行记录 + 邮箱）：权限档 auto；读 23 个对话、归类 22；起草 1 封（无内部备注）、打 5 个标签、
推送成功、trial.flag 已删；本次运行没有调用任何发信或删除。自动开任务卡不可用（start_session 在该运行里没有），
改为存开工说明加一句口令。并行读邮件撞过限流，重试成功。邮1–邮4 等 PM 回。

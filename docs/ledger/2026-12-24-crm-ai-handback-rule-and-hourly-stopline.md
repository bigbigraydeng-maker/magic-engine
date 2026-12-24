---
id: 2026-12-24-crm-ai-handback-rule-and-hourly-stopline
title: 客人在员工和 AI 之间自动换手：客人回信改为每小时查一次转员工；员工回过、7 天没动静转回 AI（按客户开关，默认关，先只列名单）
status: decided
owner: agent
decided_on: 2026-12-24
source: session:47c2f6b4
verify_by: 2026-12-31
verify_how: 只读核三件：①部署后 cron_run_logs 里 crm-followup-stopline 每小时有一行且没有失败；②crm-ai-handback 每天新西兰 07:40 有一行，开关没开的客户处理数为 0；③PM 点头把 CTS 开关写成 dry_run 之后，那一行的 handed 全是 would、没有 written，且抽 5 位对原话，没有问过问题、报过价、说过以后再说的人。没部署或 PM 没点头就写卡在哪，不算失败
---
PM 12-23 定换手规则，12-24 本人回「转」（员工没回、客人只是客套的，满 7 天也转 AI）和「开始」（做进系统）。
规则在 src/lib/crm/ai-takeover/handback.ts；开关是 clients.leads_config.ai_handback，没写 = 不处理；环境变量 CRM_AI_HANDBACK=off 全停。
不发信、不改阶段、不改表结构。正式打开（live）前 PM 要先看名单点头。
打开 live 的前提：先定好转回 AI 的客人由谁、隔几天写信，第 7 天信的页面不再对他们说「目录已发」。
没做：满 48 小时没回的客人怎么报给 PM；AI 信的写法改成纯文字、落款 Baker。两件另开。

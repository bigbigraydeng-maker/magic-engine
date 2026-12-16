---
name: social-cadence-stock-daily
description: 每天核对各账号「今天该发几条、实际发了几条、缺几条、存货够几天」，写进待办大屏一条，存货低就出补货提醒；只读
---

你是无人值守的只读定时任务。一律中文。不发布、不花钱、不改广告。
1. 跑 `python3 ~/.claude/skills/social-cadence/cadence.py check`（自动读最近一份 facts，没有就如实显示未知）。
2. 跑 `python3 ~/.claude/skills/social-cadence/cadence.py board`（只看），内容没问题再加 `--write`，把大屏条目 `cadence-gap` 写进 ~/.claude/me-todo-board/todos.json（脚本会先备份）。写完读回条目确认在。
2b. 阶段诊断已接进 board：每个账号后面带阶段（冷启动/找方向/放量/稳定守成/暂停/样本不足）。需要时跑 `python3 ~/.claude/skills/social-cadence/cadence.py diagnose` 读细节。阶段给的数字只是建议，不要自己改任何发布量；高于已定标准的建议只写进大屏等 PM 点头。
3. 补货提醒：存货天数 < 3 的账号，脚本已写进条目的 how；你只需核对一句是否合理，不要自己去做片子或发片。
4. 每天目标条数 target_per_day 为 null 的账号，只显示「目标未定」，不许自己填数。
5. 最新 facts 文件超过 2 天没更新，条目 how 里要写「数据没读到」，并往 Ray 收件箱写一行（~/.claude/channels/telegram/send.sh "消息"）。
失败怎么办：check 报错就条目照写并标「数据没读到」；本任务没有任何发布动作，不重试发布。
---
id: 2026-10-10-daily-plan-auto-publish-golive-prereqs
title: 自动发布「真发开关」打开前的 10 项必做清单（没做完不许设真发开关）
status: expired
owner: agent
decided_on: 2026-10-10
source: pr:2435
verify_by: 2026-10-17
verify_how: 设计稿 §18 逐项勾完才算做完；PM 回「go」之前，先对着清单报每一项的状态

last_checked: 2026-12-10
check_note: 12-10 逐项看过（表在改动单 4164 正文）：第 1、5、10 项早做完；第 6 项已查（CTS 在服务、旧失败记录 0 条）；第 8 项实测每轮 2–22 秒、每轮只管今明两天，不用拆；第 2 项防重发靠回执按日期去重、手动发前查自动占位、同一天不两边开；第 3、4、7、9 项没出过事，按 PM 12-10「只留出过事故的闸」不做。真发开关改由卡 2026-12-10-image-post-auto-publish 管
---
清单在 docs/specs/2026-10-10-daily-plan-auto-publish-design.md §18，来源是三位审查对 PR #2435 的共识。
没做完之前，Render 上不设 DAILY_PLAN_AUTO_PUBLISH_LIVE 和客户白名单，自动发布只演练。
12-10 结卡：不是验过了，是这份十项清单不再当开真发开关的前提；开不开改由新卡 2026-12-10-image-post-auto-publish 和 PM 那一次点头决定。

---
id: 2026-12-04-cts-rules-weekly-audit-cloud
title: CTS 规矩第 3 件：周一规矩巡检 A 到 H 改成云端每周自动跑，结果发 hello 邮箱（PM 12-04「排期开发」）
status: decided
owner: agent
decided_on: 2026-12-04
source: session:96dc6edf
verify_by: 2026-12-14
verify_how: 12-14 周一看云端巡检这次运行记录和 hello 邮箱：①运行成功且八条规矩各有数字；②数字跟本机 audit 脚本同天结果一致（差不超过 5%）；③邮件里不出现客人姓名以外的联系方式。不成先看运行记录哪一步报错。
---
排期：第 2 件上线后开工，12-10 前上线并当场试跑一次（只读，只发 hello）。
现在靠本机 ~/.claude/cts-ops/audit.ts 和定时任务，电脑关机就不跑。云端版核对一致后停掉本机那条。

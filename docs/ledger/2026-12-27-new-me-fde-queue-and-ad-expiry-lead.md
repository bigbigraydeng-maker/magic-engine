---
id: 2026-12-27-new-me-fde-queue-and-ad-expiry-lead
title: 新版 ME 待办页补全五类并带客户名、广告到期改为提前 5 天提醒并写明本月已花，已上线，等当天体检后核提醒文字
status: done
owner: agent
decided_on: 2026-12-27
source: session:02c354fd
verify_by: 2026-12-27
verify_how: 当天早上每日体检跑过后，用新版 ME 连接器只读调一家有 5 天内到期在投广告组的客户的 ad_health.todo：expiring 不为空，且每条说明里同时出现「本月截至」（或「本月已花：未读到」）和「投满下月」才算成；读回线上 api/version 仍是含改动单 325 的版本。连接器用不了就写判不了，不算不成
done_on: 2026-12-27
done_ref: doc:docs/ledger/notes/2026-12-27-new-me-fde-queue-and-ad-expiry-lead.md
last_checked: 2026-12-27
check_note: 判不了：用连接器读了 tradeplus-flooring、hbay、aquadrop、chinaexpress、magic-picks 的 ad_health.todo（2026-12-27T21:35+1300），expiring 全为空，没有 5 天内到期的在投广告组可验提醒文字；api/version 没读
---
PM 12-27 批准四个修复包里的包 1、包 3 先做；这张卡记这两包上线后的核对。
改动在新版仓库（改动单 323、325），本仓库只留这张卡和一页上线记录。
没核：登录后台看真实数据下的待办页；带本月已花的到期提醒文字（要等体检）。
包 2（每日摘要）和包 4（发帖失败自动再排）还没做，另开卡。

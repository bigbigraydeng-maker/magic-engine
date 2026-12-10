---
id: 2026-12-10-image-post-week-plan-waiver
title: 图文发布加按客户开关：开了以后图文逐条审过就能发，不再等「每周方案」批；只给 CTS 开，别的客户照旧要周卡
status: decided
owner: agent
decided_on: 2026-12-10
source: session:2567514d
verify_by: 2026-12-17
verify_how: 看四件事。①改动单合并并上线，且 CTS 的 publishing_calendar_config.image_post_week_plan_waiver 已写成 enabled=true、basis 是 PM 原话；任一没做 = 盖章「还没开」，不翻 failed。②开关打开后，CTS 已逐条审过、已授权的图文到点发出：daily_plan_auto_publish_attempts 或手动发布回执里有 Facebook 帖子编号，同一张回执的 week_pack_waived 列出这些日期和依据，开关打开之后不再出现 WEEK_PACK_MISSING。③别的客户照旧：开关之后没有别的客户在没有批过周卡的那一周发出图文。④那一周任何一份方案被点过「先不发」、或系统把那周标成暂停（held），CTS 图文仍被拦（WEEK_PACK_NOT_APPROVED）；现在后台没有「先不发」按钮，碰不到就写「没碰到」。四件都对才 verified。
---
起因：CTS 已批的图文 12-09 起全被「WEEK_PACK_MISSING」拦下。发图文前要先有一份批过的「每周方案」，但后台没有任何按钮能把它批成已同意（「本周总览」的同意点的是另一张周包卡）；12-03 那次每周出稿超时，12-07 那周连方案都没有。PM 12-09 在小助理窗口说「github 已经解决……让他们都可以去试一下」，统筹转来，作为开工许可。
做法：只改两条路共用的查周卡函数（publish-gate.ts）。开关打开后，那一周没有方案、或方案还没人批，都不再拦；逐条审核、排队回执、管理员授权、价格和海报检查一道不少。那周被点过「先不发」（重出方案也不抹掉）、系统暂停的周、读不到方案或客户设置（当作没开），照样拦。靠开关放行的日期和依据写进发布回执。刹车：删掉这项设置、撤自动发布授权、或从自动发布客户名单里拿掉。不加表不加列；默认关，没写理由 = 关。两位复核员（架构、挑错）意见已改完。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-10-image-post-week-plan-waiver--carry-to-new-me.md
按 §11：频率 高（每天两条图文）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（发布授权、对外可见）。合并要 PM 本人回「合 单号」，给 CTS 开开关要 PM 再单独点头。

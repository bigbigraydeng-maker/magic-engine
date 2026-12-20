---
id: 2026-12-10-image-post-auto-publish
title: 图文按客户常设授权全自动发：审完自动出发布准备回执和自动发布授权、每条帖子按自己的时间发、同一客户两条图文至少隔 3 小时（太近的当天不发）、一天出错只停那一天、黑名单图发前拦（图文和 Story）、Story 一条有问题只扣那一条、要人管的事并进 07:25 社媒那一条
status: done
owner: agent
decided_on: 2026-12-10
source: session:2567514d
verify_by: 2026-12-18
verify_how: 看五件事。①改动单合并上线，Render 上 DAILY_PLAN_AUTO_PUBLISH_LIVE 是 true，且 CTS 的 publishing_calendar_config 已写入 image_post_auto_authorize（enabled=true、basis 是 PM 原话）和 publish_blocked_asset_ids（完整素材编号）；任一没做 = 盖章「还没开」，不翻 failed。②开关打开后，CTS 每份审完的图文计划 1 小时内出现发布准备回执和一条 authorized_by_email 为 system:image-post-auto-authorize 的自动发布授权，没人点授权；放行时不另推 Telegram，第二天 07:25 社媒那一条里只列放不了行或被拦下的（没有就写「自动发布没有放不了行或被拦下的」）。③这些图文到点发出：daily_plan_auto_publish_attempts 有 Facebook 帖子编号，发出时间等于每条自己的时间（帖子自己的时间，或计划时间表上那一天的时间；都没写是新西兰 08:00），同一天两条图文之间不少于 3 小时；太近的那条当天记 POST_TIME_TOO_CLOSE 不发、不挪时间。④同一份计划里一天被拦时，其余日期照发（attempts 里只有那一天是 blocked）；有人撤过或收回过的计划系统没有再授权。⑤黑名单里的图没有出现在任何发出的图文或 Story 里；Story 周包里有问题的那条记成错过，其余照发。五件都对才 verified。
done_on: 2026-12-11
done_ref: pr:4215
check_note: 12-20 读库：①图文授权已开且 daily_plan_auto_publish_auth 140 条全是 system:image-post-auto-authorize；③attempts 34 条 published 全有 post_id、同天最小间隔 3:30；Render 开关、黑名单图、撤回计划未再授权没核，五件没齐不翻
last_checked: 2026-12-20
---
起因：CTS 图文每份计划都要有人点「出发布准备回执」再点「授权自动发布」，没人点，自动发布从来没东西可发；一天出错又会停掉整份计划，Story 一条有问题也停整周。PM 12-10 在小助理窗口说「我觉得可能是我们之前设的限制条件太多了。我建议还是改一改，让它尽可能都自动化的能跑起来」，统筹 169 转来，作为开工许可。
做法：客户设置里加常设授权开关；开着时，每小时那一轮先替审完的计划出回执、以系统名义写一条自动发布授权（不新建表或列，有人撤过、收回过的计划不再授权）；发布前每一天单独过闸；每条帖子可写自己的新西兰时间，或写在计划的时间表上（审过的帖子内容不动，审核不作废）；同一客户两条图文至少隔客户设置的时间（默认 3 小时），太近的那条当天不发、记原因，手动发和自动发都过这道；要人管的事（放不了行、被拦下）不另推，并进每天 07:25 社媒那一条；黑名单图在图文和 Story 发前都拦，名单写错就全拦；Story 有问题的条目扣掉、其余授权。逐条审核、价格团期海报核对、防重发一道不少。
刹车：总闸环境变量 IMAGE_POST_AUTO_AUTHORIZE_OFF 设成任意值，或删掉客户设置里那一项；已写的授权可照旧在后台撤。搬到新版要带走什么：doc:docs/ledger/notes/2026-12-10-image-post-auto-publish--carry-to-new-me.md
统筹 169 12-10 第二轮（发帖扎堆在 08:00、Telegram 推太多）和第三轮都改在这张卡里。第三轮：撞间隔时手动那一下是整批不发（提示已改成「这次整批不发」），自动发布每次只送一天、只停那一天；结果不确定、发不出去、错过的日子从昨天起也列进 07:25 那一条。黑名单先写查到的 2 个完整编号，另外 6 个短编号在老版库（素材表、视觉素材、Story 网址、存储桶）都查不到。没审过的那份计划（推广 aa452de9）系统不会授权，开开关时一并暂停那个推广。旧卡 2026-10-10-daily-plan-auto-publish-golive-prereqs 在本单结掉。12-11 上线经过（PM 原话「开」、合并、真发总开关、正式库写入、第一轮结果）：doc:docs/ledger/notes/2026-12-10-image-post-auto-publish--golive-2026-12-11.md
按 §11：频率 高（每天图文）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（发布授权、对外可见）。合并要 PM 本人回「合 单号」，给 CTS 开开关要 PM 再单独点头。

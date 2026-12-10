---
id: 2026-12-10-image-post-auto-publish
title: 图文按客户常设授权全自动发：审完自动出发布准备回执和自动发布授权、每条帖子自带发布时间、一天出错只停那一天、黑名单图发前拦（图文和 Story）、Story 一条有问题只扣那一条
status: decided
owner: agent
decided_on: 2026-12-10
source: session:2567514d
verify_by: 2026-12-18
verify_how: 看五件事。①改动单合并上线，Render 上 DAILY_PLAN_AUTO_PUBLISH_LIVE 是 true，且 CTS 的 publishing_calendar_config 已写入 image_post_auto_authorize（enabled=true、basis 是 PM 原话）和 publish_blocked_asset_ids（完整素材编号）；任一没做 = 盖章「还没开」，不翻 failed。②开关打开后，CTS 每份审完的图文计划 1 小时内出现发布准备回执和一条 authorized_by_email 为 system:image-post-auto-authorize 的自动发布授权，没人点授权；Telegram 收到「系统按客户的常设授权放行了」那条。③这些图文到点发出：daily_plan_auto_publish_attempts 有 Facebook 帖子编号，发出时间等于每条自己的时间（没写的是新西兰 08:00）。④同一份计划里一天被拦时，其余日期照发（attempts 里只有那一天是 blocked）；有人撤过或收回过的计划系统没有再授权。⑤黑名单里的图没有出现在任何发出的图文或 Story 里；Story 周包里有问题的那条记成错过，其余照发。五件都对才 verified。
---
起因：CTS 图文每份计划都要有人点「出发布准备回执」再点「授权自动发布」，没人点，自动发布从来没东西可发；一天出错又会停掉整份计划，Story 一条有问题也停整周。PM 12-10 在小助理窗口说「我觉得可能是我们之前设的限制条件太多了。我建议还是改一改，让它尽可能都自动化的能跑起来」，统筹 169 转来，作为开工许可。
做法：客户设置里加常设授权开关；开着时，每小时那一轮先替审完的计划出回执、以系统名义写一条自动发布授权（不新建表或列，有人撤过、收回过的计划不再授权；放行了推 Telegram，放不了行的每天早上 9 点多推一张清单）；发布前每一天单独过闸；每条帖子可写自己的新西兰时间；黑名单图在图文和 Story 发前都拦，名单写错就全拦；Story 有问题的条目扣掉、其余授权。逐条审核、价格团期海报核对、防重发一道不少。
刹车：总闸环境变量 IMAGE_POST_AUTO_AUTHORIZE_OFF 设成任意值，或删掉客户设置里那一项；已写的授权可照旧在后台撤。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-10-image-post-auto-publish--carry-to-new-me.md
按 §11：频率 高（每天图文）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（发布授权、对外可见）。合并要 PM 本人回「合 单号」，给 CTS 开开关要 PM 再单独点头。

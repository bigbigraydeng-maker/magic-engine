---
id: 2026-12-08-youtube-own-title-liziba
title: 每条片可以单独有一个 YouTube 标题（Facebook 文案不动）；12-14 李子坝那条在 12-11 PM 点周卡前换好标题、传好私享版、挂好纪录片
status: decided
owner: agent
decided_on: 2026-12-08
source: session:2567514d
verify_by: 2026-12-11
verify_how: 看四件事。①改动单合并并上线（正式环境 /api/clients/<CTS>/youtube/title 存在，未登录 POST 回 401，合并前是 404）；没合 → 盖章「还没合」，不翻 failed。②content_work_orders 里 29154c26 那条的 brief.youtube_title.text 是统筹核过的新标题（This Train Goes Into the Building 开头、Liziba Station, Chongqing 结尾），带 set_by / set_at / note / replaced，brief.copy.caption 跟 12-01 一字不差；e04ac348 那条没有 youtube_title。③youtube_publish_receipts 里 29154c26 有 stage=staging、status=staged 的行，detail.title 是新标题、detail.privacyStatus=private，documentary.key=chongqing-many-levels；还是 blocked → 翻 failed，check_note 写拦在哪一项。④这行回执的 detail.long_video_link 已记下 chongqing-many-levels（挂好纪录片），且 CTS 周卡那条片显示「YouTube 到点跟着发」。四件都对才 verified。
---
起因：12-14、12-18 两条片私享上传都被「标题对得上画面」拦下，因为 YouTube 标题直接用了 Facebook 文案第一句。PM 12-07 回「改」、12-08 回「做」（统筹 169 转述，我核过原话）。
只授权写 29154c26 这一条；12-18 魁星楼（e04ac348）画面里没有地名，这周只发 Facebook，不动。
写入只走 ME 后台入口（会先跑同样的上传前检查，不过就不存），不直接改数据库。到点公开那一步照旧要过七项检查，这张卡不管公开。
按 §11：频率 高 / IMPACT 高（社媒第 4 站发布）/ 收入 中 → P0。风险 A 级。接 2026-12-07-cts-youtube-follows-week-card-first-hour。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-08-youtube-own-title-liziba--carry-to-new-me.md

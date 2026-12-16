# 证据 · 2026-12-08-chinaexpress-story-publish-fix-live · 2026-12-11
fetched_at: 2026-12-11T21:35:13+1300
查了什么：新版 ME 库（只读）12-08 两条按计划自动发的快拍（新西兰 15:00、19:30）。
数字（样本 2 条）：两条 publish item 状态都是 published，都带回执；核验记录里平台回读 confirmed=true、failed=false（run 8318e803、655f9b33）。同一天更早一条（修好前，10:00）是 failed。
来源/命令：select core.plan_posts join core.publish_items（format=story，planned_at 为 12-08 02:00 与 06:30 UTC）。
没做：没有登录 Business Suite 用眼看；快拍过 24 小时即下架，用发布当时的平台回读代替。
结论：成。两条都发出去了，且当时由平台回读确认。

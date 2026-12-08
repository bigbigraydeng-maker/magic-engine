---
id: 2026-12-08-chinaexpress-story-publish-fix-live
title: ChinaExpress 快拍自动发布修好并上线，已真发成功一条
status: done
owner: agent
decided_on: 2026-12-08
source: session:240e8e31
verify_by: 2026-12-09
verify_how: 查 12-08 15:00 和 19:30 两条按计划自动发的快拍是否「已发布」且 Business Suite 里看得到；任一失败就读该条的核验记录
done_on: 2026-12-08
done_ref: doc:docs/ledger/notes/2026-12-08-chinaexpress-story-verify-fix.md
---

- PM 12-08 回「合185」后合并、上线并真发一条验证。
- 12-08 15:00 按计划自动发的快拍已发布并回读确认（run 8318e803）；19:30 那条待验。

12-08 PM 回「留着」：Business Suite 里 12/8–12/13 的 17 条备份快拍不删，这几天快拍每天约 6 条（新版 ME 3 条 + 备份 3 条）。19:30 快拍的核对照旧。
12-08 PM 回「先不删」：Business Suite 里 12/17–12/31 那 8 条露电话或手写编号的旧快拍暂不删，照原计划会从 12/17 18:00 起陆续发出。
- 12-09 核（session:df4991fe）：新版 ME 执行记录里 12-08 10:51、15:00、19:30 三条快拍都是「成功」（19:30 那条 655f9b33）。每日计划页上标「失败」的是修复前的 12-06 15:00、12-07 10:00/15:00/19:30、12-08 10:00 五条，原因都是旧版核对太快判失败并撤回；这些旧卡别点「批准并排期」，可「移出计划」。Business Suite 里没有逐条看。

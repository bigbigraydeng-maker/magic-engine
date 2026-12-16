---
id: 2026-12-17-cts-frame-launch-pool-approved-check
title: 框内自动开投的审核加一项：每条素材必须是 PM 已批入素材池、在推广期内的视频，否则不开投
status: decided
owner: agent
decided_on: 2026-12-17
source: session:ca3e0d15
verify_by: 2026-12-24
verify_how: 合并部署后看老版 ME 运行记录：flywheel_actions 里 action_type=ads.frame_review_receipt 的回执 checks 含 key=creative_in_approved_pool；若到期时仍没有任何框内草稿（这条线没人起草），改看主干代码 review-checks.ts 的 deterministicChecks 里有这一项且 frame-launch 测试全过，算成
---
12-17 PM 要求把老版 ME 的 CTS 脸书广告流程查一遍、有问题就修。查到：框里写着「新广告内容要 PM 看过才上」，但自动开投的审核只拦黑名单素材，不查素材是否入池。
这条改动让审核读客户素材池：视频不在已批准池里、推广期过了或没写、只有图片、池子读不到，一律不开投。只会让开投更严，不会多花钱。
截至 12-17 这条线从没真开过广告（框内回执 0 条）。

---
id: 2026-12-06-cts-youtube-shorts-outlet
title: CTS 工厂片接通 YouTube Shorts——人点一次「转公开」同时发 Facebook 和 YouTube，七项检查都有证据、读回是公开才算发出
status: decided
owner: agent
decided_on: 2026-12-06
source: session:2567514d
verify_by: 2026-12-20
verify_how: PM 第一次点「公开」后，YouTube 回执是 published，且第二天自测那一行 YouTube 是「通」。查法：youtube_publish_receipts 里 CTS 有 stage=public_step、status=published、no_publish=false 的行；次日社媒自测那一行写「YouTube 通」。到期还没人点过公开 → 只盖章写「还没点过」，不翻 failed
---
按 §11：频率 中 / IMPACT 高（社媒第 4 站发布）/ 收入 中 → P2。风险 A 级。
设计说明：docs/specs/2026-12-06-youtube-shorts-outlet.md。
「已挂关联长视频」这一项 YouTube 接口做不了、也读不回，记录入口还没定，这一项现在一律不过 → 不会真公开，等统筹窗口定做法。

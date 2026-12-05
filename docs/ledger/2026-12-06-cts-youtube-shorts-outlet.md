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
挂点（统筹 12-06 定）：周卡「同意这一周」当场转公开、Facebook 这一下真转公开了，才发一次 YouTube；预览不发、没抢到不发、Facebook 失败或只是同步不发、到点自动公开不发（回执写原因）。后台先核对 Facebook 记着这次点击、点击不超过 30 分钟，再查上传前能查的六项（含长视频），过了才私享上传。按钮只在 YouTube 真接通、长视频有记录来源、且预览过会真转公开的视频时写「Facebook + YouTube Shorts」。
「已挂关联长视频」YouTube 接口做不了、也读不回，**怎么记录等 PM 定**；定之前点了 YouTube 一条都不上传、不公开（12-06 第 4 次试跑 25 条全停在上传前，0 上传）。每条片每次点击只有一次 YouTube 机会（后续事项）。
周卡如果开的是「到点自动公开」，YouTube 不会发；Facebook 转公开在生产上还从没用过（12-06 查 37 条记录全无授权）。

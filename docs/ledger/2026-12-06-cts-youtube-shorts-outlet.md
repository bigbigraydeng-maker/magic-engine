---
id: 2026-12-06-cts-youtube-shorts-outlet
title: CTS 工厂片接通 YouTube Shorts——审片通过先私享上传、窗口在工作室挂好纪录片、人点一次「转公开」同时发 Facebook 和 YouTube，七项检查都有证据、读回是公开才算发出
status: done
owner: agent
decided_on: 2026-12-06
source: session:2567514d
verify_by: 2026-12-20
verify_how: PM 第一次点「公开」后，YouTube 回执是 published，且第二天自测那一行 YouTube 是「通」。查法：youtube_publish_receipts 里 CTS 有 stage=public_step、status=published、no_publish=false 的行，且对应的 staging 行 detail 里有 long_video_link（谁挂的、哪一集、读回文字）；次日社媒自测那一行写「YouTube 通」。到期还没人点过公开 → 只盖章写「还没点过」，不翻 failed
done_on: 2026-12-07
done_ref: pr:4101
last_checked: 2026-12-20
check_note: 12-20 读 youtube_publish_receipts：public_step 共 8 行全是 blocked、没有 published；staging 52 行 blocked，最后一次 12-20 05:02 UTC。还没有一次成功公开，按卡上写法只盖章不翻 failed
---
按 §11：频率 中 / IMPACT 高（社媒第 4 站发布）/ 收入 中 → P2。风险 A 级。
设计说明：docs/specs/2026-12-06-youtube-shorts-outlet.md。
PM 12-06 回「行」定了「挂关联长视频」走三步：① 审片页批准就私享上传（只有自己看得见；上传前先查四项固定检查和纪录片对不对得上，不过就不传）② 窗口在 PM 的 Chrome 里打开 YouTube 工作室，只把客户自己那一集纪录片挂成「相关视频」，不点公开，再用 ME 管理接口记下谁挂的、几点、哪一集、读回文字 ③ PM 在周卡点「同意这一周」，Facebook 照旧，挂好纪录片、七项都有证据的同时在 YouTube 转公开。10-18 那条规矩没放宽。
纪录片只用客户配置里自己的几集（CTS：重庆、杭州、上海、苏州），按标题里第一个城市词对；对不上不传，回执写原因，Facebook 不受影响。点击永远不上传；没副本就写上传那一步的真实原因。
到点自动公开仍不发 YouTube。12-06 第 5 次试跑（31 条 CTS 工单，假网络）：11 条对上纪录片，5 条私享上传、挂片、点公开后读回是公开；其余 26 条 0 次上传。后续：谁按计划去挂纪录片留到「总管每日消息」那一刀；对话里批的片不会自动私享上传（周卡有「先传私享版」按钮）。；搬到新版要带走什么：doc:docs/ledger/notes/2026-12-06-cts-youtube-shorts-outlet--carry-to-new-me.md

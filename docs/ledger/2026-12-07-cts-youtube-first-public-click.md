---
id: 2026-12-07-cts-youtube-first-public-click
title: CTS YouTube Shorts 第一次点公开——PM 在周卡点「同意这一周」后，挂好纪录片的片在 YouTube 回执是 published，第二天自测那一行 YouTube 显示「通」
status: done
owner: agent
decided_on: 2026-12-07
source: session:2567514d
verify_by: 2026-12-12
verify_how: PM 第一次在 CTS 周卡上点「同意这一周」以后：youtube_publish_receipts 里 CTS 至少有 1 行 stage=public_step、status=published、no_publish=false，且对应 staging 行 detail 里有 long_video_link；点击后第二天 07:15 社媒自测那一行 YouTube 写「通」。到期还没人点过 → 只盖章写「还没点过」，不翻 failed；点了但 YouTube 没有 published → 翻 failed，check_note 写回执拦在哪一项（例如没挂纪录片）
done_on: 2026-12-07
done_ref: doc:docs/ledger/2026-12-07-cts-youtube-follows-week-card-first-hour.md
last_checked: 2026-12-24
check_note: 这次读到了回执表：12-11 至 12-23 公开这一步共 11 行，全被拦，抽看最近 4 行原因都是到点时没人点同意；没有一条公开。没人点过，按卡上写法不算不成。判据已被 2026-12-15-cts-youtube-follow-next-try-1224 接替
---
到期日依据：CTS 没改周卡节奏，用平台默认（周四出卡、周五批、周一起发），下一张卡 12-10 出、12-11 批，点完第二天 12-12 看自测。替代 2026-12-06-cts-youtube-shorts-outlet 的 12-20（那张判据冻结改不了，已翻 done，done_ref pr:4101）。
12-07 首次真跑（PM「合 4101」后）：「Shanghai At Dusk」私享上传 Kg6vM5kCPe4，读回私享、频道是 CTS；164 号在 PM 的 Chrome 里给它挂上海那集纪录片作「相关视频」，刷新读回在，已在 ME 记下；没点公开。它排 12-11 定时发 Facebook，不在 12-14 那周的卡上，所以 YouTube 会一直是私享（定时发不带 YouTube，设计如此）。
要验收能过：12-11 PM 点之前，得有人在周卡上点「先传私享版」，再把过了检查的片逐条在工作室挂好纪录片、在 ME 记一笔。这一步目前没人负责，留给「总管每日消息」那一刀；没人做，PM 点了 YouTube 也只会被「没挂纪录片」拦下。
按 §11：频率 中 / IMPACT 高（社媒第 4 站发布）/ 收入 中 → P2。
12-07 补记（164 号第三刀）：「先传私享版 + 挂纪录片」现在由每天 06:50 自动补传和本机 08:30 / 20:30 挂纪录片窗口接手（卡 2026-12-07-social-steward-first-runs）。另查到正式环境周卡是「到点自动公开」模式：点周卡只放行 Facebook 到点发，YouTube 到点只记一条「当时没人点，不跟着发」——不改规则的话，这张卡到期多半只能写「点了但 YouTube 没跟」。要不要让 YouTube 跟着周卡走，已问统筹转 PM。12-07 收口：PM 回「跟」，规则改成周卡点同意＝YouTube 也点了头、到点跟着 Facebook 发。这张卡的判据（人点公开、12-12 看）不再适用，冻结改不了，翻 done，后续看 2026-12-07-cts-youtube-follows-week-card-first-hour（12-15 到期）。

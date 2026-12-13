---
id: 2026-12-07-cts-youtube-follows-week-card-first-hour
title: CTS 周卡点同意后，第一条片到点 Facebook 发出去、YouTube Shorts 跟着发——12-14 18:00 那条到点有 YouTube 结果，第二天总管消息照实写
status: decided
owner: agent
decided_on: 2026-12-07
source: session:2567514d
verify_by: 2026-12-15
verify_how: 看三件事。①12-11 PM 在 CTS 周卡（12-14 那周）点了「同意这一周」且勾了 12-14 那条片：flywheel_actions 里这条片的 payload.scheduled_go_public 有 youtube_follows.week_card_run_id。没点、没勾、或点的时候 YouTube 没接上（回执写「这次只放行 Facebook」）→ 只盖章写哪一种，不翻 failed；改动单 12-14 前没合 → 盖章「还没合」，不翻 failed。②12-14 18:00 那条 Facebook 到点真发出去后，youtube_publish_receipts 里 CTS 这条片有 stage=public_step、detail.authorizationBasis=week_card 的行：status=published 且读回公开 → 成；被拦（例如还没传私享版、七项检查没过）→ 翻 failed，check_note 写拦在哪一项；Facebook 发出去了却一行 week_card 回执都没有 → 翻 failed（链路断）。③12-15 07:25 社媒总管那条 Telegram 里有「昨天到点自动公开的…YouTube」一段，写的跟回执一致。三件都对才 verified。
check_note: 12-14 起总管消息只写必须 PM 做的事，判据③那一段不再进 Telegram；改看 12-15 07:25 同一条运行记录的 summary.steward 里 youtube.hour_runs 和 summary.agent_items，内容要跟回执一致
---
替代 2026-12-07-cts-youtube-first-public-click（人点公开、12-12 到期的判据冻结改不了，已翻 done 指到这张）。
为什么是 12-15：PM 12-07 回「跟」，12-11 点同意后那一周最早的片 12-14 18:00 发，第二天 07:25 总管消息报结果。
已知风险：12-14、12-18 两条片私享上传都被「标题对得上画面」拦下，不改标题重传，到点 YouTube 不跟（片子的问题，不是改动坏了）。细节见 docs/ledger/notes/2026-12-07-cts-youtube-follows-week-card-first-hour.md。
设计说明：docs/specs/2026-12-07-youtube-follows-week-card.md。
按 §11：频率 高 / IMPACT 高（社媒第 4 站发布）/ 收入 中 → P0。风险 A 级。；搬到新版要带走什么：doc:docs/ledger/notes/2026-12-07-cts-youtube-follows-week-card-first-hour--carry-to-new-me.md

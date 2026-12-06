---
id: 2026-12-06-cts-ads-frame-decided
title: Ray 12-06 定下 CTS 广告的「框」——每个自然月脸书、谷歌搜索、YouTube 三样合计有上限，每个合格客人有上限（先只判脸书），5 件不许 AI 自己做主，不给试验金；只管 CTS，数存在老版 ME 库里 CTS 的客户配置，不进仓库
status: decided
owner: agent
decided_on: 2026-12-06
source: session:c81525b1
verify_by: 2026-12-08
verify_how: 查老版 ME 库 client_automation_policies——CTS 有且只有一行 action_key = client_frame.ads 当天生效（effective_to 为空），metadata 里币种 NZD、每月上限算在内的是 meta、google_search、youtube 三样、每个合格客人上限只判 meta、no_touch 正好 5 条、trial_budget 是 0、decided_by 是 Ray；两个金额跟 Ray 定的一致（真数对照本机私密笔记 docs/clients/_ledger-private-notes/2026-12-06-cts-ads-frame.md，不进仓库）。这一行要等主脑改动单合并、统筹通知后才写；还没写只盖章写原因，不判不成
---
Ray 在统筹窗口逐条答完四条，整张读回后回的确认（原话和真数在私密笔记，不进仓库）。
框里的事（暂停、减钱、给效果好的加钱、在广告之间和三样之间挪钱，月合计不超上限）以后 AI 自己做、事后告诉 Ray；框外的（5 件不许碰、新开任何广告、试新人群）先问 Ray。
现在系统只做到「按框判」：卫青主脑早报读这一行（台账卡 2026-12-06-ads-weiqing-head-reads-client-frame）；执行拦截、AI 自己动手是以后「动手」那一刀，那时 mode 才改成 auto_approve，并再问 Ray。
别的客户各定各的框，这里的数和清单不能套到别家。

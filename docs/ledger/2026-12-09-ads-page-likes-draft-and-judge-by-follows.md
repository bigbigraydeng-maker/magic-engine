---
id: 2026-12-09-ads-page-likes-draft-and-judge-by-follows
title: 老版 ME 的广告草稿多一种「主页涨粉」（只投 Facebook、全部暂停建、只能从开投确认卡由 PM 点名打开）；巡察和卫青早报对涨粉组按新增粉丝判、不按留资判，花了钱没涨粉只提醒不自动停
status: done
owner: pm
decided_on: 2026-12-09
source: session:c81525b1
verify_by: 2026-12-12
verify_how: 先查改动单合没合、上没上线；没上线只盖章写原因。上线后查第一个客户第一张「主页涨粉」草稿：①建成了，系列、组、广告三层都是暂停，组的优化目标是主页赞、版位只有 Facebook；②建创意那一步没被脸书拒（「赞主页」按钮写法被接受）；③开投后第一个早上的卫青早报里有「涨粉广告（…按涨了几个粉判，不按留资判）」那一行。三条都在算成；②被拒算不成，把脸书报的错写进证据。草稿还没建（素材没过审、没入池）就只盖章写原因，不算不成
done_on: 2026-12-09
done_ref: pr:4151
last_checked: 2026-12-23
check_note: 12-23 连续两次判不了：老版库里没有可只读查的涨粉草稿记录入口，夜巡读不到，交 PM 或广告窗口确认是否建过涨粉草稿
---
代码：src/lib/ads-strategy/page-likes.ts（草稿规则）、ad-draft.ts、src/lib/meta/ad-publisher.ts（建到脸书）、rules/page-likes-result.ts（数粉丝）、portfolio/diagnostics/d3-spend-no-result.ts（巡察只提醒）、agents/weiqing-head/（早报那一行）。
只加这一种，别的都不加（统筹 12-09 拍板，PM 12-09「不要搞复杂了」）。上线后什么都不会自己建或自己开：草稿要人起草，开投要 PM 本人在开投确认卡点名。
已知没修：老客受众的攒播放量组仍被巡察按留资判，不在这次范围。
第一次真建时多看一眼：回读要求脸书返回的落点是「主页」，脸书若不返回这个字段，草稿会被拦成「不能开」（拦的方向安全，但要知道是这个原因）。
搬到新版要带走什么见 docs/ledger/notes/2026-12-09-ads-page-likes-draft--carry-to-new-me.md。

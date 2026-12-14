---
id: 2026-10-27-social-daily-overview-ui
title: 社媒日常「本周总览」页改版：待你处理置顶，修订版折成一条作品
status: expired
owner: agent
decided_on: 2026-10-27
source: session:d380bf84
verify_by: 2026-10-28
verify_how: 读回线上三页（本周总览 / 短视频 / 图文帖子）。本卡管总览：顶部有「待你处理 N 件」、真发已开只占一条横幅且还有「去 Story 页授权 / 停」、同一条片的修订版只占一行并写「共 N 版」、页面里没有「库里记为」「尚未接入」「放行规则」。四项都对上算成；缺哪项就在 PR 的试跑截图里对照找差异。
done_on: 2026-10-27
done_ref: commit:fc8e949fffab324ae34ab8aeeeaca211b3c0ae1b
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
PM 要在 2026-10-28 给客户演示，要求三个标签页先升级界面。本卡是第一页（本周总览）。
只改展示层，不改数据查询、接口、数据库，不改授权 / 真发 / 停的逻辑和按钮去向。
短视频、图文帖子各有自己的卡和 PR。

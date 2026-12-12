---
id: 2026-10-12-factory-review-tiles-pr2482
title: 视频工厂审片页改成平铺卡片（按团筛选、已作废折叠），等合并上线
status: expired
owner: agent
decided_on: 2026-10-12
source: pr:2482
done_on: 2026-10-12
done_ref: pr:2482
verify_by: 2026-10-13
verify_how: 合并部署后 PM 打开审片页，看待审是平铺卡片、标题能认出团和第几条、点团筛选只剩该团、已作废默认收起；三处都对才算成
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：PR 2482 已于 10-11 合并，平铺卡片组件 OrderTile.tsx / ReviewInbox.tsx 在主干；判据要 PM 本人打开审片页看三处，夜巡不替判
---
PM 10/12 嫌审片页竖排长列表对不上号，要求平铺。
只改显示，通过、驳回、发布的逻辑没动；风险级 C。
后续事项（评论有意不修）：手动选客户标志不重置、自动切客户优先级、历史只能看到全局最近100条。

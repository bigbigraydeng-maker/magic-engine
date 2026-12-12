---
id: 2026-10-24-goal-deposited-seat-progress
title: 报名目标可以按已收定金的座位计进度
status: expired
owner: agent
decided_on: 2026-10-24
source: doc:docs/clients/cts/2026-10-18-cts-ad-plan-vs-agent-capability.md
verify_by: 2026-11-07
verify_how: 目标写上出发日范围并变为进行中后，下一次自动刷新的当前值等于范围内、起点日之后、已标已收定金且未取消的人数；没写范围的报名目标仍按成交笔数。
done_on: 2026-10-24
done_ref: pr:3078
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
报名数在目标自带出发日范围时改计座位数。范围写在目标已有的辅助指标里，不写死客户。
定金标记才算一笔，尾款不加；取消的不算。人数、出发日、定金日期缺了就不出数字；来源缺了单独标未知，座位照计。
统计起点是周期开始日和目标创建日里较晚的那天，只计这天及之后的定金。
进度公式还会再减目标起点，所以起点不是 0 时不出数。
没有改投放计划，没有写生产库。

---
id: 2026-10-14-social-readonly-report-script-queued
title: 社媒巡检「只读每周报告脚本」不再问 PM：转 97 号统筹按顺序排期，未开工
status: expired
owner: agent
decided_on: 2026-10-14
source: doc:docs/specs/2026-10-13-social-daily-agent-design.md
verify_by: 2026-10-28
verify_how: 看 97 号是否已排期该脚本；已排就看是否有一次对真实主页的只读试跑输出（不得打印请求地址和响应头）；没排就在复盘日提醒
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
设计稿 8.1-6：读日历对照表和主页动态，跑巡检清单里能自动做的项，只读、不写库、不发布、不花钱，小 PR。
PM 10-14 新规矩：小事不再问 PM。这件由 87 号定为「排期事项」，交 97 号统筹排先后；前置：安全问题修好前不碰自动回复类。

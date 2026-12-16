---
id: 2026-11-03-social-readback-panel-r1
title: 社媒 R-1：本周总览下「发后成绩」只读面板（图文 / Reel / Story，T+4 与 T+72）
status: expired
owner: agent
decided_on: 2026-11-03
source: pr:3548
verify_by: 2026-11-10
verify_how: 管理员打开客户社媒日常「本周总览」，总览下方有「发后成绩」；Network 里 GET social-readback 为 200；未到点显示「还没到点」，无回执显示「过点没读到」，非数字不冒充 0；非管理员 403。与已有「发出去的 Reel 72h」块（reel-readback）并存、不重复审批或发布。
done_on: 2026-11-09
done_ref: pr:3548
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
调研报告 R-1：接 loadPostPerformance，纳入 factory_reel；只读 API + 面板。不碰周包批准、cron 登记、Meta 权限、迁移。R-2/R-3 另开 PR，不与此合并。
审查两条 P2：排期图文按 scheduled_publish_time 与 measure_at 判断公开时间和 4h/72h，不按提前提交的 published_at；Story 登记按已展示条目的 idempotency_key 查询，避免无序截断 200 把已登记显示成未登记。

---
id: 2026-12-16-crm-booking-passengers
title: 订单追踪加客人名单（每位客人的房间、床型、饮食、护照、信息来源），可按出发日期导出 CSV；新表待 PM 批准后才建
status: decided
owner: agent
decided_on: 2026-12-16
source: session:96dc6edf
verify_how: 新表建好后，在付款总览选一个出发日期，给一张订单录两位客人（一位写信息来源、一位不写），看到不写的那位灰色标「未确认」，上方人数行和导出的 CSV 都对得上；对不上就算不成
---
分支 claude/crm-booking-passengers。新表 crm_booking_passengers 只加不删，迁移文件不自动执行，要 PM 点头后再建。
写入都走数据库函数并记进订单事件日志（日志只记改了哪几项，不记姓名等个人资料）。
床型默认「待定」；信息来源为空的值在页面上灰色显示「未确认」，CSV 有「信息来源」一列。
没有从邮件自动填客人，也没有调用任何 AI。

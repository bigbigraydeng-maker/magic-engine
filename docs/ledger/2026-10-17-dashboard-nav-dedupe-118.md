---
id: 2026-10-17-dashboard-nav-dedupe-118
title: 后台侧栏补齐没入口的管理员页，客户总览把社媒和出片各收成一个门
status: expired
owner: agent
decided_on: 2026-10-17
source: pr:2743
verify_by: 2026-10-20
verify_how: 登录后台看侧栏能点到电话、自动任务健康、转化、Flywheel、MCP Keys；打开任一客户总览的工具页，社媒和出片各只剩一张卡，次级链接都能打开
done_on: 2026-10-17
done_ref: pr:2743
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：11-10 侧栏重做后，电话/自动任务健康/转化/Flywheel/MCP Keys 五个链接都在 admin-sections.ts，对应页面文件都在；要登录点，判不了
---
PM 10-17 授权"补入口+合并"。盘点称 20 页无入口，实测真孤儿 6 个，已全补；CRM 早在 9-28 收成一张卡，未再改。

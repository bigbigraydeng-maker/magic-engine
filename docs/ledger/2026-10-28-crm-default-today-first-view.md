---
id: 2026-10-28-crm-default-today-first-view
title: CRM 第一眼进来改成「今天先联系」，不再是 1000 多人的平铺大表
status: expired
owner: pm
decided_on: 2026-10-28
source: session:96dc6edf
verify_by: 2026-10-30
verify_how: 上线后打开 CTS 的 CRM「客户跟进」：不带任何参数进来应直接是「今天先联系」分段名单，页面右侧有「看全部客人」按钮；从今日待办邮件点单个客人的链接仍直接打开那个人
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
问题：PM 反馈 CRM 第一眼进来很懵——默认是 1224 人的平铺大表，真正回答「先联系谁」的视图藏在按钮后面。
修法：不带参数进来默认进「今天先联系」；带 ?contact= / ?assignee= / ?view=all 的老链接仍进平铺名单。只改默认入口和文案，不改数据与排序规则。
当场试跑：本机假数据渲染前后对比图已给 PM 看，相关 6 个测试文件 71 条全过；上线后的真实页面尚未看。

---
id: 2026-12-21-wa-outreach-public-listing-tier
title: PM 定走方案二：WhatsApp 外呼给「对方网页公开的商务号码」单开一档，改动单等 PM 亲手合
status: decided
owner: pm
decided_on: 2026-12-21
source: issue:4338
verify_by: 2026-12-24
verify_how: 平台仓库改动单 281 已合并，且新版 ME「Magic Engine 官方」外呼状态里 public_listing.enabled 仍为 false（没人私自打开）算成；没合就在大屏提醒 PM
---
PM 12-21 回「走方案二」。平台仓库改动单 281（A 级，含数据库结构变动 0181，留 PM 亲手合）：
- 公开号码单独一档，不冒充同意；只有服务端外呼接口能建能发；证据要网址加号码原文；默认关，默认每天 5 条、累计 50 条；号码质量不是绿色或读不到就整体暂停，只有员工能解除。
- 顺手堵旧口子：旧发模板接口拒发营销模板。
本机测试、独立审查已过。打开这一档、绑卡、换专用新号码都还要 PM 本人决定。
未做：没发消息、没开这一档、没绑卡。

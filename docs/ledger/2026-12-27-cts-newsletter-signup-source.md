---
id: 2026-12-27-cts-newsletter-signup-source
title: CTS 官网订阅已开始记录来源，两周后按来源数一遍，看人到底从哪来
status: decided
owner: agent
decided_on: 2026-12-27
source: session:ba1b1384
verify_by: 2027-01-11
verify_how: 只读拉 CTS 邮件名单，取 12-27 下午以后新增、SOURCE 以 web_ 开头的人，按 web_via_ 标签和表单计数；同期官网新增里九成以上带标签算记录正常，满 10 人才下来源结论，不足就只报数。去掉 me_source_test 那条测试
---
官网改动已上线（chinatravel 仓库改动单 348），12-27 真实订阅测试读回正确。
标签 web_via_facebook 不等于广告：只带 fbclid 的分不清付费或免费。
已在名单里的老订阅者不补来源；订阅事件没进谷歌分析（Tag Manager 没设转发）。

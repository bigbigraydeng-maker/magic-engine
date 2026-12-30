---
id: 2026-12-30-google-review-auto-reply-per-client
title: 谷歌评价自动回复做成客户可选功能，默认关；谷歌批准接口之前，真实评价一条都还没回过
status: decided
owner: agent
decided_on: 2026-12-30
source: doc:docs/specs/2026-12-30-google-review-auto-reply-v1.0.md
verify_by: 2027-01-14
verify_how: 先查谷歌是否已批准评价接口（配额不再是 0）。批了就接通第一个客户，用「先看看会怎么回」出预览，再放开一条好评，到谷歌页面核对文字一致；没批就记下谷歌的答复，另开新卡
---
设计见 docs/specs/2026-12-30-google-review-auto-reply-v1.0.md。用假谷歌跑通了全程，没有碰真实谷歌。
同一家店不能两处都自动回：开这个之前先停掉原来的方式。
鲁班对话里的「发布到谷歌商家」同时改成只出草稿，补上 2026-10-18-luban-gbp-publish-bypasses-kernel 那条缺口。

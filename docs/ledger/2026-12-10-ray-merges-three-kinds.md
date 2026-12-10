---
id: 2026-12-10-ray-merges-three-kinds
title: 能撤回的自动合，撤不回的和对外动作留给 Ray
status: decided
owner: pm
decided_on: 2026-12-10
source: doc:.github/merge-authorization.md
verify_by: 2026-12-11
verify_how: 这张改动单合进主干后，下一张非草稿的 A 级 PR 应自动出现带完整提交号的 @claude 审查请求；若改动行里有删字段、改预算或改 Meta 凭证，PR 上应 @ 大瑞一次。草稿不贴。
---

Ray 2026-12-10 当晚改口。能撤回的代码和文档，包括 A 级和加表加字段，审查签过且检查全绿就自动合，合完 @ 他一句。亲手合的是撤不回的库改动、Meta 密钥、会新建或改动广告系列/预算/出价的代码，以及花钱、对外发布、发邮件的新功能。广告预算每天上下 20% 由 AI 自己改，只写在规则里，这次不改广告代码。上线仍不自动回退。#3881 关闭。#4167 不按原样合。

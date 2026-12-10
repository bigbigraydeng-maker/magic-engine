---
id: 2026-12-10-ray-merges-three-kinds
title: 只有删数据、改预算出价、改 Meta 凭证才留给 Ray 亲手合
status: decided
owner: pm
decided_on: 2026-12-10
source: doc:.github/merge-authorization.md
verify_by: 2026-12-11
verify_how: 这张改动单合进主干后，下一张非草稿的 A 级 PR 应自动出现带完整提交号的 @claude 审查请求；若改动行里有删字段、改预算或改 Meta 凭证，PR 上应 @ 大瑞一次。草稿不贴。
---

Ray 2026-12-10 拍板。新增表和新增字段改走机器检查加 Claude 签字后自动合。A 级每次新提交自动请 Claude 签当前提交号。Codex 不挡合并。#3881 关闭。#4167 不按原样合。

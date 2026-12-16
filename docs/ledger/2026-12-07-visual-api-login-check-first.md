---
id: 2026-12-07-visual-api-login-check-first
title: 图片工厂视觉接口改成先查登录再看参数，不登录的空请求也回 401，巡检不再误报鉴权漏洞
status: verified
owner: agent
decided_on: 2026-12-07
source: session:cf2a9e13
verify_by: 2026-12-14
verify_how: 4116 合并上线后，不登录向 /api/visual/video 发空请求 {} 应回 401（合并前是 400）；#3089 巡检不再报「鉴权漏洞没修」
done_on: 2026-12-07
done_ref: pr:4116
last_checked: 2026-12-14
check_note: 合并上线后不登录空请求回 401，巡检不再报漏洞
verified_ref: doc:docs/ledger/evidence/2026-12-07-visual-api-login-check-first--2026-12-14.md
---
A 级，等 PM 回「合 4116」。线上带假编号不登录本来就是 401，这单只改返回顺序，不放宽权限。

---
id: 2026-10-27-remotion-render-size-cap
title: 成片太大传不上去时，出片先把码率封顶，并在上传前拦住
status: expired
owner: agent
decided_on: 2026-10-27
source: issue:3239
verify_by: 2026-10-29
verify_how: 出片机单测里，短片码率封在每秒约 10 兆比特；超过 48 MB 的成片在上传前被拦住，错误里写明超过存储上限。抽一条真片确认体积低于存储上限。
done_on: 2026-10-27
done_ref: pr:3245
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
刀 8 的前置：成片超过存储对象上限时，上传会直接失败。本卡只记渲染码率上限和上传前拦截。
不改发布开关，不碰广告账户，也不改库。验收看单测和抽片体积。

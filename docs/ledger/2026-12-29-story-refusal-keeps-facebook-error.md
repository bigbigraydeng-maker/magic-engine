---
id: 2026-12-29-story-refusal-keeps-facebook-error
title: Facebook Story 发不出去时，运行记录里留下 Facebook 的原话
status: decided
owner: agent
decided_on: 2026-12-29
source: session:865c6adb
verify_by: 2027-01-12
verify_how: 查 story-lite-publish 运行记录；下一条被拒或结果不明的 Story 应带 provider_error（步骤、状态码、错误码、原话）且不含密钥；期间没有失败则记为判不了。
---
起因：12-28 晚一条 CTS Story 被拒，只记下了「被拒」两个字，原因无从查起。
只加记录，不改状态和重发规则；停掉的那一包 Story 不在本单恢复。

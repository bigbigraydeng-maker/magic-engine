---
id: 2026-12-26-pr-guardrails-three-rules
title: 提交代码时机器自动拦三类 AI 常犯的错：旧品牌色、隐藏的 SEO 文字块、泄露生产编号和密钥
status: decided
owner: agent
decided_on: 2026-12-26
source: issue:4400
verify_by: 2026-12-30
verify_how: 合并后看下一批新 PR 的检查列表里有「ME guardrails」且为绿；抽 3 个新 PR 读它的日志，确认没有误拦正常改动；若有误拦，写清是哪条规则哪一行并改规则。
---
新增 scripts/ci/check-me-guardrails.mjs，只看 PR 新增的行，接进 pr-light-checks 的 ME guardrails 一步，不改现有必过检查名。
旧色值在 tailwind 色板和 DESIGN_SYSTEM.md 里仍是后台现行 token，所以只拦新写的色值字面量，不拦 me-* 类名；是否整体退役旧色板要 PM 定。

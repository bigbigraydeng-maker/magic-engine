---
id: 2026-12-01-prospect-pool-design-awaiting-pm
title: 后台找客户工具：PM 已回「开始」，第一步已写完等审查和合并
status: done
owner: agent
decided_on: 2026-12-01
source: session:4f56650e
done_on: 2026-12-03
done_ref: doc:docs/specs/2026-12-01-prospect-pool-collector-v0.2.md
verify_by: 2026-12-05
verify_how: 看第一步改动单是否开出、定时开关默认关（PROSPECT_POOL_ENABLED 未配）、PR 里有当场试跑记录；未开单就问窗口
---
PM 2026-12-03 在对话里回「开始」（含记公开业务邮箱）。设计稿 docs/specs/2026-12-01-prospect-pool-collector-v0.2.md。
第一步：建表脚本、采集程序、后台页签「出海客户池」、Inngest 定时（开关默认关）。接下来要 PM 点头：「合」→「上线（建表+试跑）」→「开开关」。
工具不发邮件、不填表单。发信办法仍未解决（见 2026-12-01-exhibitor-pipeline-decision-1207）。

---
id: 2026-12-18-slim-enquiry-daily-digest
title: 每日 CRM 咨询早报收成短行动清单（回复优先 + 电话 + AI 一行汇总）
status: failed
owner: agent
decided_on: 2026-12-18
done_on: 2026-12-18
done_ref: pr:4334
source: issue:4332
verify_by: 2026-12-19
verify_how: 合并后首个 07:00 NZDT，查 cron_run_logs 中 crm-enquiry-daily-digest：completed、CTS sent=true；信主题含 replies+calls 计数；正文有 REPLY FIRST 与 CALLS TODAY，无昨天咨询长名单；AI 行人数与昨日 system/AI 发信回执一致（只读核对）。
last_checked: 2026-12-22
check_note: 12-22 读运行记录：新版上线后 12-20、21、22 三个早上跟进清单都是空（读取失败），信里没有 REPLY FIRST 和 CALLS TODAY
verified_ref: doc:docs/ledger/evidence/2026-12-18-slim-enquiry-daily-digest--2026-12-22.md
---
Issue 4332：英文早报约 30 行；REPLY FIRST 只看邮件/WhatsApp/短信文字；Calls booked 为 0 时隐藏；AI 汇总读发信回执而非 ai_takeover_since。
试跑：vitest 注入 deps 跑通编排与渲染，不发真实邮件（见 PR 4334「当场试跑」）。
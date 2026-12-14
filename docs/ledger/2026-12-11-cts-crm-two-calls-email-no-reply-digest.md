---
id: 2026-12-11-cts-crm-two-calls-email-no-reply-digest
title: CTS 跟进：两通没接才交 AI；邮件没回音提醒员工；每天早报列出今天要跟的人
status: done
owner: agent
decided_on: 2026-12-11
done_on: 2026-12-11
done_ref: pr:4210
source: session:70fc3f5a
client: CTS Tours NZ
verify_by: 2026-12-14
verify_how: ①试判准确率：12-18 查 contact_touchpoints.metadata->'ai_handoff_feedback' 里 correct=true 的占比和打分条数，不到 20 条就再等一周。②合并上线、CTS 设置 min_calls_before_ai=2 之后，看 12-13 早上 info@ctstours.co.nz 收到的早报有「Follow up today」一段（Second call due / Our email, no reply 两组有名字和链接）；查库确认只打过一通没接的新客人，两天内没有被 AI 接走（contact_automation_events 里没有 ai_takeover_on）。不成：先看那天早报运行回执里的 followups 字段是不是 null。
last_checked: 2026-12-14
check_note: ②已见：客户设置两通电话=2；早报 12-13、12-14 早上发出，followups 有第二通 7/3、邮件没回音 19/17。①试判打分 0 条（要 20 条，判据写 12-18 查）。只打一通的新客人有没有被 AI 接走未逐个核。12-18 后再判
---
PM 12-11 回「做」：CTS 人和 AI 分工方案 v0.4 的四件事放在一单里（PR 4210）。
①两通没接才交 AI（客户设置 min_calls_before_ai，CTS 合并后设 2）②员工名单写清「打过没接 / 邮件没回音」③CTS 早报加「Follow up today」④通话后 AI 试判「留给员工 / 交给 AI」，只判不动，员工点对错。
试跑（只读不发）：该打第二通 18、邮件没回音 20；30 天通话试判交 AI 8、留员工 46、拿不准 41。
完整说明：docs/ledger/notes/2026-12-11-cts-crm-two-calls-email-no-reply-digest.md

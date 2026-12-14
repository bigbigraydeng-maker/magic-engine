---
id: 2026-12-07-factory-dead-letter-9-archive-ask-pm
title: 视频工厂 9 单 CTS 死信（08-28～10-25 被检查拦下）要不要归档，等 PM 回话
status: verified
owner: agent
decided_on: 2026-12-07
source: issue:3089
verify_by: 2026-12-14
verify_how: PM 回「归档」后，工单表 dead_letter 状态应为 0 单、这 9 单状态为 archived；PM 回「留着」则把本卡改 expired 并写原因
done_on: 2026-12-11
done_ref: pr:4192
last_checked: 2026-12-14
check_note: 9 单全部读回为 archived
verified_ref: doc:docs/ledger/evidence/2026-12-07-factory-dead-letter-9-archive-ask-pm--2026-12-14.md
---
9 单都是出片前检查故意拦下的，自动重跑不会救活。归档是改生产数据，必须 PM 本人回话才做。PM 12-11 回「归档」，已归档并读回确认（9 个工单号和细节见 docs/ledger/notes/2026-12-11-factory-dead-letter-9-archived.md）。注意 12-09 后又新进 4 单死信，不在本次批准范围，验时只看这 9 单。

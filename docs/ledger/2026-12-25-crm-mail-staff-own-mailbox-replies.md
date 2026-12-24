---
id: 2026-12-25-crm-mail-staff-own-mailbox-replies
title: 同事从自己邮箱回客人、抄送公司邮箱的信，要记到这位客人名下并算「有人回过」；多人往来的信按每封真正的收发人归人
status: decided
owner: agent
decided_on: 2026-12-25
source: session:47c2f6b4
verify_by: 2026-12-31
verify_how: 只读核上线后同事邮箱发来的信（往来记录里带 staff_sender 的）：①收件人是客人的都带 staff_to_guest 且不标 automated；②到邮箱里按同事域名搜同期的信逐封对，没有漏；③抽 5 位客人核没有把内部信、自动回执算成回过。期间没有这类信就写明，不算失败
---
PM 12-25 回「修漏收」。12 月真实 15 封：11 封完全没进系统，3 封进了但被当成机器发的，1 封收件人不在系统里。
代码 src/lib/microsoft/mail-ingest.ts（messageTargets）、mail-graph.ts；认不到收件人时行为不变，绝不新建人。
还没做：我们把客人的信转给同事或供应商时，客人那边仍会显示「回过」。

---
id: 2026-12-13-cts-enquiry-daily-first-call-48h
title: CTS 员工早信加一段「48 小时内进来、还没人联系的广告客人」，漏打一天不再从信里掉出去
status: decided
owner: agent
decided_on: 2026-12-13
source: session:96dc6edf
verify_by: 2026-12-14
verify_how: 12-14 上午只读查当天 7 点早信的运行记录（cron_run_logs，job_name 为 crm-enquiry-daily-digest）：状态 completed、sent 为 true、followups 里有 first_call 这个数且不是 null。再用只读脚本按同一时刻重算名单，人数对得上；抽 3 位核对进来时间在 48 小时内、之后没有电话记录。
---
PM 2026-12-13 在 171 号窗口回「做」（小助理转述；只改代码、不新增收件人，属能撤回）。
- 早信原来只列昨天进来的人；现在「Follow up today」那一格最上面多一段，列最近 48 小时从 Facebook 表单进来、还没人联系的客人，等得最久的排最前，最多列 30 位。
- 「没人联系」不另写判法：用 CRM 名单同一套（segmentContact 的新客人未联系，以及以前聊过又新填表的回头客）；本段只加 48 小时和表单渠道两个条件。打过没接的仍归「第二通」，AI 已在跟的不列。
- 12-13 只读试跑（不发信）：48 小时内表单客人 16 位，16 位全部没人打过电话，全部列出。
- 搬到新版要带走什么：docs/ledger/notes/2026-12-13-cts-enquiry-daily-first-call-48h--carry-to-new-me.md

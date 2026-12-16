---
id: 2026-10-29-crm-mailchimp-sent-record
title: CRM 客人抽屉里看不到我们用 Mailchimp 发给他的邮件（含每天的欢迎信）——把「发出」也记进时间线
status: expired
owner: agent
decided_on: 2026-10-29
source: session:96dc6edf
verify_by: 2026-11-03
verify_how: 合并后手动触发一次 mailchimp-activity-sync 并读回执（sentRecorded 大于 0、没有 error、时长在预算内）；打开 3 位收过欢迎信的客人抽屉，应看到「Mailchimp 发出《…》」；名单上这些客人的「最近联系」和分段没有被机器信顶乱
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
PM 2026-10-29 发现：Mailchimp 发的欢迎邮件在 CRM 抽屉里不显示。
根因：每天同步只拉「打开/点了链接」的人，只收到没打开的人一条都不记；我们发出的邮件库里几乎没有记录（出站仅 7/29 一天 25 条）。
做法：同步里加读收件人名单，只记客户配置里标题前缀匹配的邮件（欢迎信）；每个已认出的客人记一条「发出《主题》」的机器标记出站触点；不建新人、不改阶段、不做 7 天上限闸。同时修 4 处会被机器信误导的读取（AI 判阶段、补同事真信、抽屉最后一句、抽屉标注）。缺省不记，开启要 PM 亲口一句。A 级。

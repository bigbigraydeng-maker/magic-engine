---
id: 2026-12-17-crm-sent-mail-keeps-subject
title: 从 CRM 里发出的邮件要记下邮件标题，「已联系」自动改「已报价」才能认得出推荐信
status: decided
owner: agent
decided_on: 2026-12-17
source: doc:src/lib/crm/advance-after-quote.ts
verify_by: 2026-12-24
verify_how: 合并上线后只读查 contact_touchpoints 里来源 microsoft_mail、外发、没有 counterparty 字段（即 CRM 里发出）的新行；至少 10 行才判，其中 9 成以上 metadata.subject 非空算成；不足 10 行写「样本不够」顺延一周
---
CRM 里发信时写的触点（mail-send.ts 的 writeTouchpoint）原来不记标题，又抢先占了邮箱同步的同一个幂等键，同步那行带标题的被丢掉，报价规则从 11 月底起对 CRM 发的信一直不触发。
修法：新信记同事填的标题，回信记 Graph 草稿上真实的标题；不知道就不记。旧数据不回填。

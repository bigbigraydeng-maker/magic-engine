---
id: 2026-12-04-crm-list-speed-remeasure-await-pm
title: CRM 客人列表提速：重新量过，等 PM 选先做「排队的读取改成同时读」还是原计划第三步
status: decided
owner: pm
decided_on: 2026-12-04
source: session:d12cc804
verify_by: 2026-12-11
verify_how: PM 回话后，选中的那一刀开出改动单；上线后在 CTS「今天先联系」和「全部客人」各量 5 次服务器耗时，对照本卡证据文件里的数字，没变快就写 failed
---
测量与对比结果见 docs/ledger/evidence/2026-11-16-crm-list-read-shadow-compare--2026-12-04.md。
原第三步（没变就不重读）只帮「今天先联系」约一半次数；「谁在看官网」那几个排队读取两个名单每次都在付。
任何一刀都要 PM 点头后才写代码。

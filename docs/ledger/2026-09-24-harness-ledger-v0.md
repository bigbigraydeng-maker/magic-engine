---
id: 2026-09-24-harness-ledger-v0
title: 建台账最小版：一条一文件、待办邮件每天读、改代码不写台账合并前拦、夜巡核实
status: expired
owner: pm
decided_on: 2026-09-24
source: session:beef24ba
verify_by: 2026-09-30
verify_how: ①合并后第一个工作日的今日待办邮件出现"Magic Engine 平台治理"栏下以「台账」开头的条目（NAL Messenger 那张卡过了 9/27 就该出现）；②一个故意写 done_ref pr:999999 的测试 PR 被「Ledger refs exist」拦红。两条都成才算成
done_on: 2026-09-24
done_ref: pr:1984
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：12-07：main上five-kinds.ts第285-289行ledger_*五种条目仍全归dev类=只进后台开发欠账，条件①按字面不会进邮件正文；条件②拦红测试未重做；是否按现状算成要PM定，判不了
---
PM 2026-09-24 拍板，DeepSeek 实现、Fable 窗口复审，子牙 + 魏征设计审各一轮。设计在 docs/specs/2026-09-24-harness-ledger-v0.md。
不做：只改台账目录的 PR 免合并审批（PM 待定）。

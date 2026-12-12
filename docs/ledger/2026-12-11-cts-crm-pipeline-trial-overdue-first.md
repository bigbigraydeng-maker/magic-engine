---
id: 2026-12-11-cts-crm-pipeline-trial-overdue-first
title: CTS CRM 试用页「等第一次联系」一栏改成超时优先：等得最久的排最上面
status: decided
owner: agent
decided_on: 2026-12-11
source: pr:4195
verify_by: 2026-12-12
verify_how: 打开 CTS CRM 下的 /crm/pipeline-trial，「等第一次联系」一栏最上面几位都带「超时」，而且填表时间从上往下越来越近；说明文字写的是「超时的排最前面」。
---
PM 2026-12-11 对 76 号窗口的排序提问回「超时优先」（汇总窗口转述；只读页面的排序，可撤回）。
- 只改页面传的排序参数和一句说明文字；分栏的纯函数没改，两种排序都已有测试。
- 只对这张试用页生效，CTS 平时用的「今天先联系」仍是最新的先打（PM 10-30 定）。

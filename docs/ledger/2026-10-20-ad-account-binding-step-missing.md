---
id: 2026-10-20-ad-account-binding-step-missing
title: 客户可以绑多个广告户，但系统里没有「绑定广告户」这一步的界面，要先出设计再做
status: expired
owner: agent
decided_on: 2026-10-20
source: session:ec90bb17
verify_by: 2026-10-30
verify_how: 119 号交出「广告户绑定」设计稿（流程、权限、校验、回执、解绑与欠款停用的显示），并通过子牙和魏征两审；设计稿里写明设置页如何新增和解绑第二个广告户，不再靠改数据库
done_on: 2026-10-20
done_ref: doc:docs/specs/2026-10-20-ads-account-binding-picker-design.md
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---

PM 10-20 指出：一个客户可能有多个广告户，系统里应该有绑定这一步。设计稿已写完并经子牙和魏征三轮复审、已合并存档（第一刀只做「列候选账户、加第二个广告户、改标签」；解绑、换主账户另出设计），本期不写代码，未排期。
待 PM 确认一件业务问题：是否永久禁止两个客户共用同一个广告账户（设计里的全局唯一索引会把它变成硬规则）。

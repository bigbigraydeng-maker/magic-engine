---
id: 2026-10-25-manual-prescription-draft
title: 人工处方只能先存成草稿，周更不能盖掉它
status: expired
owner: agent
decided_on: 2026-10-25
source: issue:3127
verify_by: 2026-10-27
verify_how: 合并部署后，调用手工处方接口能存下一份草稿且状态仍是草稿；下一个周二的自动开方不会把这份草稿批准或盖掉。
done_on: 2026-10-25
done_ref: commit:258ba6a45eba176a5859faab59b75df156eb5d6e
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：本机相关测试和类型检查已过。还没合并，所以生产上的周二自动开方还没验。
last_checked: 2026-12-11
---
新入口只把给好的处方存成草稿，开方人固定是广告 Agent，每个动作都必须是人工执行。
不改表结构。没有已完成体检时存不进去。周更不会批准或盖掉这份草稿。

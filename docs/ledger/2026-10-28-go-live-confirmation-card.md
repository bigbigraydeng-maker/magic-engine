---
id: 2026-10-28-go-live-confirmation-card
title: 开投只认确认卡，审批页不再直接开广告
status: expired
owner: agent
decided_on: 2026-10-28
source: doc:docs/ledger/2026-10-27-p0-confirmation-card.md
verify_by: 2026-10-31
verify_how: 内部账号打开广告审批页，检查没过时确认是灰的并写原因；点确认之前广告不会开。点不做只留记录，系列仍暂停。用测试替身，不真花钱。
done_on: 2026-10-28
done_ref: pr:3316
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---

审批页不再用「开始投放」直接开广告。开投走刀 7 的确认卡。
对话框还没做，以后调同一个接口，不要另写一张卡。
建暂停草稿仍是另一刀，这张卡只认已经在等点头的暂停草稿。

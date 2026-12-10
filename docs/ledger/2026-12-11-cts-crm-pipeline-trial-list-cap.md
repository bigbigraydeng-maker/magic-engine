---
id: 2026-12-11-cts-crm-pipeline-trial-list-cap
title: CTS CRM 试用页每栏名单从最多 200 位放到 400 位，「等第一次联系」一栏能看全
status: decided
owner: agent
decided_on: 2026-12-11
source: pr:PRNUM
verify_by: 2026-12-12
verify_how: 打开 CTS CRM 下的 /crm/pipeline-trial，「等第一次联系」一栏拉到底能看到今天和昨天填表的客人，底下没有「这里只列前 N 位」这句。
---
12-11 线上核「超时优先」时发现：这一栏 327 位只列前 200 位，改成超时优先后最新进来的客人排在最后，被截掉看不到。
- 上限放到 400，这一栏能列全；「人工在跟」897 位仍会截断，页面有说明。
- 76 号窗口自己定的技术修正，不改分栏、不改排序。

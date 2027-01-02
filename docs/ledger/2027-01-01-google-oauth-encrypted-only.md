---
id: 2027-01-01-google-oauth-encrypted-only
title: Google 授权令牌只写加密表，旧明文表停写；兜底读取等确认后再关
status: decided
owner: agent
decided_on: 2027-01-01
source: issue:4450
verify_by: 2027-01-07
verify_how: 合并上线后，旧表 google_oauth_tokens 没有新的更新时间、新授权落在加密表；线上覆盖对账 missing/inactive/narrower/other_account 全为 0 后由大瑞决定设 GOOGLE_OAUTH_LEGACY_READ=off
---
开关默认开：加密表取不到令牌时只读兜底旧表，不写回。2027-01-01 只读对账旧表授权都已在加密表。
旧表数据另开单处理；回退代码会让上线后新授权的客户需重新授权，优先向前修。

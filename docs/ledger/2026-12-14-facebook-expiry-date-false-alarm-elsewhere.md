---
id: 2026-12-14-facebook-expiry-date-false-alarm-elsewhere
title: 设置页和今日待办邮件还按记录上的日期说 Facebook 授权「到期就是真的断了」，要改成跟社媒总管同一个判法
status: decided
owner: agent
decided_on: 2026-12-14
source: session:2567514d
verify_by: 2026-12-21
verify_how: 看 src/lib/platform-oauth/connection-health.ts 和 src/lib/pm-todo/platform-connection-items.ts：Facebook 过了记录日期、之后 72 小时内真发成过的，不再产出 token_expired；连接标成 error 的照旧报。合并后读一次今日待办那一轮的记录，CTS 没有 platform_connection_token_expired。没排上就在 check_note 写原因。
---
那个日期是连接时系统自己写的「60 天后」（api/auth/facebook/callback 的 TOKEN_LIFETIME_DAYS），主页授权不按它断；实查见 2026-12-05-cts-meta-page-authorization-expiry-check 的证据。
判法已有现成的：src/lib/social-line-selftest/platforms.ts 的 pastRecordedDate，复用，不另写一套。
按 §11：频率 高 / IMPACT 中 / 收入 低 → P2。今日待办邮件 PM 已不看，所以不急。

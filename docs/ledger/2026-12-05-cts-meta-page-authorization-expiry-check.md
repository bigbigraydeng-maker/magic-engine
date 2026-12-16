---
id: 2026-12-05-cts-meta-page-authorization-expiry-check
title: CTS 的 Facebook 主页授权系统记的到期日是 12-07，到期后核三件事还通不通
status: verified
owner: agent
decided_on: 2026-12-05
source: session:7bfbcc70
verify_by: 2026-12-08
verify_how: 只读查 2026-12-07 13:28（新西兰时间）之后：①12-08 07:00 的 Story 是否发出；②评论自动回复是否仍有成功记录；③是否仍有新的 Facebook 表单客人进 CRM。三项都正常 = verified；任一项断了 = failed，并通过 Telegram 请 PM 在客户设置页「社媒连接」重新连接主页。
done_on: 2026-12-14
done_ref: commit:4a14b7d601a0
verified_ref: doc:docs/ledger/evidence/2026-12-05-cts-meta-page-authorization-expiry-check--2026-12-14.md
last_checked: 2026-12-14
check_note: 到期后 Story 发出 19 条、评论照回、表单一直有新客人，授权没断；12-08 那条 Story 没发是因为当时没人点授权，不是授权到期
---
认领：统筹窗口（7bfbcc70）。出处：2026-12-05 只读核实 platform_oauth_connections（provider=meta, purpose=legacy）与 src/lib/platform-oauth/connection-health.ts。
老版 ME 里 CTS 的 Facebook 主页连接（2026-07-31 建，2026-10-08 重连过一次）记录的到期日是 2026-12-07 00:28 UTC。connection-health.ts 把 Meta 标成不能自动续期（refreshable: false），系统只在到期之后才往今日待办里报「授权已到期」，到期前没有任何提醒；而今日待办邮件 PM 11-28 说过没人再看。
发 Story、回评论取的是存下来的主页授权（token-selection.ts 的 loadStoredPageToken），取的时候不看到期日。存下来的是用长期用户授权换出来的主页授权，这类授权按 Facebook 的规矩一般不按日期过期，但 12-05 没有实测，所以到期后会不会真断属于「没核实」。
日历 2026-12-08 09:00 已有提醒。

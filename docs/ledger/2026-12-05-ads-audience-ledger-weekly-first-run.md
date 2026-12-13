---
id: 2026-12-05-ads-audience-ledger-weekly-first-run
title: 广告「找人」台账 + 每周一只提议的「本周想试哪群人」做好了，先只对 CTS 开；等第一次自动运行核对
status: verified
owner: agent
decided_on: 2026-12-05
source: doc:docs/specs/2026-12-05-ads-audience-ledger-v1.md
verify_by: 2026-12-07
verify_how: 查 cron_run_logs 里 job_name=ads-audience-weekly-proposal 在 2026-12-07 新西兰 08:30 之后有一条；CTS 那一行 ok=true、dry_run=false、delivery=sent，且 PM 的 Telegram 收到「【找人 · 每周提议】」一条、最后一句是「以上是提议，开投要你点头。」= 成。记录写 no_clients = 服务器没填 ADS_AUDIENCE_LEDGER_CLIENT_IDS；没有记录 = 没上线或 Inngest 没 Sync；delivery=no_chat_ids 或 telegram_unconfigured = 对话编号或机器人没配——这几种都判不成，交 PM。
done_on: 2026-12-05
done_ref: commit:40e488812
last_checked: 2026-12-13
check_note: 12-07 08:30 自动跑成并推出（delivery=sent，非演练）；以接口回执为准，未看 PM 手机
verified_ref: doc:docs/ledger/evidence/2026-12-05-ads-audience-ledger-weekly-first-run--2026-12-13.md
---
只读台账页 /dashboard/clients/[id]/ads-health/audience-ledger + 每周一 08:30 Telegram 提议；不建 / 改 / 删任何名单，不改广告和预算。
本机当场试跑用 CTS 真实数据（只读取数）跑过台账、断点、拼消息；线上整条链路要等上线后第一次运行才算验过。
上线前要在服务器设置里填 ADS_AUDIENCE_LEDGER_CLIENT_IDS（只填 CTS），并在 Inngest 后台 Sync 一次。
日历提醒：2026-12-07 09:30「查一下「找人·每周提议」第一次自动跑成没成（CTS）」。

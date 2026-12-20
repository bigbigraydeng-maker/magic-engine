---
id: 2026-12-11-cts-crm-pipeline-trial-page
title: CTS CRM 加一个只读试用页「客人跟进一览」（分栏 + 时限 + 超时），不进导航、不动现有面板，给 CTS 员工先体验
status: done
owner: pm
decided_on: 2026-12-11
source: pr:4187
verify_by: 2026-12-18
done_on: 2026-12-11
done_ref: pr:4187
verify_how: 用 CTS 员工账号打开 CRM 下的 /crm/pipeline-trial（完整地址在备注文件），能看到各栏人数和超时数、点一栏出名单、「打开客人记录」进现有客人页；现有 CRM 顶栏没有多出入口。12-18 前问 PM：CTS 试用后的意见，决定要不要转正、做第二刀。
last_checked: 2026-12-20
check_note: 12-20 要 CTS 员工账号登录才能打开试用页，夜巡读不到；还要 PM 收 CTS 试用意见，判不了
---
PM 2026-12-11 在 76 号窗口：「派新的 agent 去检查，如果没有问题就安排上线，但是不要改 CTS 的使用面板，给我一个测试页面，我让 CTS 体验一下」。
- 只读：不发信、不改客人状态、不加表；分栏是「跟进进度」同一份分组上的一层映射，两页不会打架。
- 独立审查提的 4 条必须改都已照改；「待报价」没有可靠判据，这一栏不出人数。
- 12-11 已上线并用浏览器核过（线上读数 8.8 秒）；等第一次联系一栏按 PM 12-11「超时优先」排（单 4195）。
- 细节和搬到新版要带走什么，见 docs/ledger/notes/2026-12-11-cts-crm-pipeline-trial-page--carry-to-new-me.md。

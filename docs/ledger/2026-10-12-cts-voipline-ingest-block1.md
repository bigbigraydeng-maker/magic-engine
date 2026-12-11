---
id: 2026-10-12-cts-voipline-ingest-block1
title: CTS 员工电话接入第一块写好了（接收通话事件→写客户记录→录音只记引用），但真实通话还没验过
status: expired
owner: pm
decided_on: 2026-10-12
source: session:96dc6edf
verify_how: 等 CTS 在 VoIPLine 门户配好并拿到真实事件样例后，用受控测试号码打 6 种电话，查原始事件进了没、通话状态对不对、客户记录里只有一条。没有真实样例前字段名只是按别名表读的
done_on: 2026-10-12
done_ref: pr:2462
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：电话通道实际接的是 Twilio 不是 VoIPLine：生产库原始事件 3204 条（处理 2700、忽略 504，全是 twilio 类型，最新 12-09），通话 574 条全部结束、同一通话编号无重复、568 条对上客户、570 条写进客户记录；卡上要的 VoIPLine 六种测试电话没打过
---
PR 2462 草稿，A 级，合并等 PM 回「合」；生产库迁移等 PM 回「同意」。门户配置清单见 docs/clients/cts/2026-10-12-voipline-setup-checklist.md。
没做：录音下载、转写、摘要、待确认页面、保存期限清理。

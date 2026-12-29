---
id: 2026-12-29-crm-guest-waiting-48h-in-pm-todo
title: 客人在等、满 48 小时没人回，每天在今日待办里报给 PM 一条（按客户开关，默认关；PM 12-29 选「打开」）
status: verified
owner: agent
decided_on: 2026-12-29
source: pr:4435
verify_by: 2027-01-08
verify_how: 只读核：①PR 有没有合并；没合并就写卡在哪，不算失败；②合并后没写 leads_config.ai_handback.report_waiting 的客户，今日待办里没有 crm_guest_waiting；③给 CTS 写成 true 之后的下一个工作日，今日待办有一条，人数和当天 crm-ai-handback 回执里满 48 小时的 waiting、we_owe 对得上（去掉回执之后员工联系过的），抽 5 位对原话确实在等
done_on: 2026-12-29
done_ref: pr:4435
verified_ref: doc:docs/ledger/evidence/2026-12-29-crm-guest-waiting-48h-in-pm-todo--2026-12-30.md
last_checked: 2026-12-30
check_note: 12-30 首封邮件里的总数、点名 5 位和顺序与当天回执一致；5 位都是客人最后说话、没人回
---
补的是 2026-12-24-crm-ai-handback-rule-and-hourly-stopline 里「没做：满 48 小时没回的客人怎么报给 PM」。规则本身没有改。
PM 12-29 在卡片上选「打开」：检查通过后合并，并给 CTS 打开。
做法：读每天换手判断的回执，不另调 AI，不加表，不加定时任务。一个客户一条，写总数，点名最近 5 位；回执之后员工回过的当天去掉。回执没有或太旧，出一条「没算出来」给开发，不当成没人在等。
12-29 用正式数据试跑（只读，没发信）：57 位客人自己来问过、40 位是电话里问的或只填了表单、23 位是我们答应过没做的。
没解决的：①旅行社同行替客人来问的，换手判断记成「不是客人」，不在这条里，靠已有的 email_reply_due（只看邮件）兜；②换手判断拿不准的 40 多位不在这条里；③没有「等回复」的筛选页，链接落在全部客人页，要搜名字。

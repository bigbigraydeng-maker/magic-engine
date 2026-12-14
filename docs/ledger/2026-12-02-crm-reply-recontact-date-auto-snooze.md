---
id: 2026-12-02-crm-reply-recontact-date-auto-snooze
title: 客人回信说「几月再联系」时，CRM 自动把他推迟到那个时候并留一条引用原话的备注
status: decided
owner: agent
decided_on: 2026-12-02
source: session:96dc6edf
verify_by: 2026-12-16
verify_how: 开关打开（CTS 的 leads_config.crm_reply_recontact.enabled=true）后一周，看 Inngest 函数 conversation-reply-recontact 的运行结果：snoozed 的每条都点开客人页，备注里的原话和客人邮件一致、推迟日期对；skipped 的抽 5 条看理由合理。出现一条日期不对或客人其实在问问题却被推迟，当天关开关并报 PM
---
PM 2026-12-02 回「做」。只认客人自己的原话，模型只负责找原话，日期由代码算；拿不准一律不动。
开关默认关，打开要在 clients.leads_config 里写 crm_reply_recontact（见 PR 说明），这一步要 PM 点头后才做。
首版只接邮件；Messenger / WhatsApp 加进 SUPPORTED_CHANNELS 即可。邮件正文只存前约 255 字，填满的回信会因「可能被截断」跳过。

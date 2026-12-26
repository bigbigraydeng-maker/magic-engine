---
id: 2026-12-25-newsletter-pause-in-conversation
title: 客人正在和我们书面往来时暂停收群发信，30 天没往来自动放回；先只列名单，PM 点头才真的打标记
status: done
owner: agent
decided_on: 2026-12-25
source: session:f36a1196
verify_by: 2026-12-26
verify_how: 只读查 cron_run_logs 里 mailchimp-conversation-pause 的回执：开了试跑后每天一条、dry_run 为 true、write 全是 would，抽 5 位核对往来记录没有把退信、自动回复或我们单方面发信算成往来；没开开关就写明，不算失败
done_on: 2026-12-25
done_ref: pr:4395
last_checked: 2026-12-26
check_note: 12-26 读 cron_run_logs：只有 1 次运行（12-25 18:50 UTC，47 位客户端名单，dry_run=true，47 条 write 全是 would，无报错）；每天一条还没满一天、抽 5 位核往来记录没做完，判不了，明晚再看
---
PM 12-25 在卡片上选「做，30 天没往来放回」，并要求先看名单、点头后才真的打标记。
代码 src/lib/mailchimp/conversation-pause.ts；开关 leads_config.newsletter_pause，没开就不碰这个客户。
只摘系统自己加的标记；以前别人打的只列出来。退订状态不动，也不往名单里加人。
没做：旧标记由谁打的没查实；只在邮件里提到、没记进 CRM 的「以后再联系」日期认不出来。

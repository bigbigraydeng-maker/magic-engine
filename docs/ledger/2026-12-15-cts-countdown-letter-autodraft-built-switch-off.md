---
id: 2026-12-15-cts-countdown-letter-autodraft-built-switch-off
title: 倒计时信自动起草做出来了（只存停用的草稿，不发）；开关默认关，等 PM 说才开
status: decided
owner: agent
decided_on: 2026-12-15
source: session:96dc6edf
verify_by: 2026-12-22
verify_how: 12-22 只读查三件：①clients 表里 CTS 的 letter_autodraft 开关是什么（没写就是关）；②开了的话，cron_run_logs 里 crm-letter-autodraft 最近一轮是 completed，summary 里 drafted 的每一封在 crm_email_templates 里是第 1 版、状态 disabled、作者 letter-autodraft@system；③triggered_sends 里没有任何一行是这个任务产生的（它不发信）。开关还没开就写「没开」，不算失败。
---
接 12-04 卡「倒计时信、感谢信自动起草」：这一单只做倒计时信，感谢信在 ME 里还没有排期和页面，另开一单。
- 做法：某个发信日里只要有人写好并登记了一封，系统就照它给同一天其他团各起草一封，存成「停用」的第 1 版，页面上能看能改；不发、不放行，已有正文的信不碰。
- 起草出来的字只许来自已登记的信：多出链接、数字、价格、占位符就不存，记进运行记录；机器写的草稿不会再被当成样板。
- 那个发信日一封人写的都没有时不起草，运行记录写明「要人先写一封」（2 月 3 日那批现在就是这样）。
- 只读试跑（12-15，没调模型、没存）：CTS 1 月 6 日那批缺 2 封，都找得到样板。真调模型的整条试跑还没做，要 PM 点头（每封约几分钱）。

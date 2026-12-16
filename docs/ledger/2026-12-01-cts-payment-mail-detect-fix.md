---
id: 2026-12-01-cts-payment-mail-detect-fix
title: 自动认收款邮件：信里没写金额的定金不再丢——客人阶段自动改「已付定金」（客户要单独打开）、其余列出来推 PM
status: decided
owner: pm
decided_on: 2026-12-01
source: session:ca3e0d15
verify_by: 2026-12-03
verify_how: 改动单合并上线后的下一次早 6 点运行，cron_run_logs（conversion-daily-pipeline）的 summary.payments 里有 stageItems 和 fetchErrorStatuses；开关没开时阶段一个没变；读不出的信比 12-01 那次的 18 封少。开关打开要 PM 看过名单再说。算成：三条都对。不成时第一步：看 fetchErrorStatuses 里是什么状态码，报 PM
---
PM 12-01 回「修」。查清的原因：11-04 后 6 位被认出 26 次，都因信里没写金额丢掉，只记在运行日志里；每天读不完、读不出的也不告诉人；11-16 至 11-23 没跑是 Inngest 免费额度用满。
做了：新增「阶段通道」——公司自己发信确认收到定金就改客人阶段，不写成交、不报脸书；同行代理、转发、收件人对不上、提到取消、之后阶段又被改过的，写了金额的、以前自动改过一次的、会被阶段回传报给广告平台的，一律只列出来给人看；像收款的信先读；并发 5 改 3，限流重试一次。认信的句子规则没动（独立审查查出加宽会误认，撤了）。
开关 payment_email_detect.advance_stage_without_amount 默认关，关着时只记「本来会改谁」。11 月真实信件内存试跑：会自动改 5 位，列给人看 7 封，没有误改。
推 PM 的 Telegram 走本机定时任务，合并上线、看到第一份名单后再建。已和 CRM 窗口对过，不撞车。

---
id: 2026-12-06-ads-audience-proposal-retry
title: 每周「找人」提议没过核对时带着原因重问模型一次；等 12-07 第一次自动推送，核对回执里记下了重问情况、提议用上了
status: verified
owner: agent
decided_on: 2026-12-06
source: session:ee0ff441
verify_by: 2026-12-07
verify_how: 查 cron_run_logs 里 job_name=ads-audience-weekly-proposal 在 2026-12-07 新西兰 08:30 之后的那一条；CTS 那一行有 model_attempts 字段（说明这次的改动已上线）、delivery=sent 且 model_status=used = 成。model_retried=true 时看 model_attempts 两次各是什么状态、model_chosen_attempt 用了第几次。model_status 是 unreadable 或 all_dropped = 不成，把 model_attempts 和 proposals_drop_reasons 交回开发窗口；没有 model_attempts 字段 = 新代码没上线，先查合并和部署。
done_on: 2026-12-06
done_ref: commit:1862a1f5e
last_checked: 2026-12-13
check_note: 回执有 model_attempts，重问一次后取第 2 次，delivery=sent、used
verified_ref: doc:docs/ledger/evidence/2026-12-06-ads-audience-proposal-retry--2026-12-13.md
---
12-06 第二次线上演练 0 条提议：模型回答里用了英文双引号，整段读不出来（unreadable）。
改法：读不出或有提议被丢时，把「哪条、踩了什么、踩线的那一小段」告诉模型再问一次，最多一次，取好的那次；两次都在同一步里，合计不超过 105 秒。
提示词写明编号只放 refs、测试跑几天由系统定、引用用「」；正文里整段等于台账编号的数字当编号；核对规则没有放松。
回执新增 model_retried / model_attempts / model_chosen_attempt；两次的原话只在演练时存。

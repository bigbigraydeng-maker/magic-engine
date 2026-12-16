---
id: 2026-12-06-ads-audience-proposal-number-check
title: 每周「找人」提议不再被数字核对误杀；等 12-07 第一次自动推送，核对「推出去了、而且模型的提议用上了」
status: verified
owner: agent
decided_on: 2026-12-06
source: session:ee0ff441
verify_by: 2026-12-07
verify_how: 查 cron_run_logs 里 job_name=ads-audience-weekly-proposal 在 2026-12-07 新西兰 08:30 之后的那一条；CTS 那一行 delivery=sent 且 model_status=used = 成（模型自己答「这周没有值得试的」也记 used，算成）。model_status=all_dropped 看同一行 proposals_drop_reasons 是哪种核对没过；unreadable = 模型回答读不出；skipped = 台账不全没请模型——这三种都判不成，交回开发窗口。没有记录或 delivery 不是 sent，按卡 2026-12-05-ads-audience-ledger-weekly-first-run 的判法查。
done_on: 2026-12-06
done_ref: commit:7b5d84333
last_checked: 2026-12-13
check_note: 12-07 那次 delivery=sent、model_status=used、保留 2 条提议
verified_ref: doc:docs/ledger/evidence/2026-12-06-ads-audience-proposal-number-check--2026-12-13.md
---
12-06 线上演练两条提议全被核对丢掉：模型用中文写数字、引了名单名的后半截，旧规则都当成编数字。
新规则只放过「换算后对得上台账」的数和名单名完整的一段；小数、分数、百分号、倍、成、约数照样整条不要。
旧卡判据只看推出去没有、没看提议用上没有；判据字段冻结，所以新开这张卡补 model_status=used。
上线后统筹窗口在 Inngest 后台再发一次演练，核回执里的 model_status、proposals_drop_reasons、prepare_ms。

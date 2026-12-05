---
id: 2026-12-01-cts-orders-backfill-from-mail
title: CTS 邮件里公司已确认收款但漏记的成交补进客户管理——5 张订单、4 位定制团客人只改阶段、改两处旧错
status: done
owner: pm
decided_on: 2026-12-01
done_on: 2026-12-01
done_ref: doc:docs/ledger/2026-12-01-cts-orders-backfill-from-mail.md
source: session:ca3e0d15
verify_by: 2026-12-02
verify_how: 12-02 早 6 点回报脸书的任务跑完后，生产库 crm_bookings 里 evidence_ref 以 MAIL 开头的 5 张订单仍有效、定金已收尾款未收；其中从脸书表单进来的 2 位，在 me_sale_outcomes（outcome_kind=lead_stage，lead_stage=Deposit Paid）和 me_conversion_writebacks 各有一条且发送成功。算成：订单 5 张都对、2 条都发成功；不成时第一步：看那次任务的错误，报 PM
---
PM 12-01 看过逐位清单后回「补」。只补 CTS 自己在邮件里确认收到钱的；只有客人自己说付了的 2 位没动，等 CTS 确认。
定制团在团目录里没有对应的团，建不了订单，只改客人阶段；旅行社代理不改阶段。
另取消 1 张重复订单，1 张误标已收的尾款改回未收。名单含客人信息，只在 PM 本机。
顺带查到：自动认收款邮件的功能开着，11-04 之后一条都没认出来，原因没查。

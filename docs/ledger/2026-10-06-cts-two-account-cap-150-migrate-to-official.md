---
id: 2026-10-06-cts-two-account-cap-150-migrate-to-official
title: PM 定 CTS 个人户与官方户每日预算合计不超过 150、广告逐步迁到官方户；生产库两户上限已改为 120 和 30 并经 PM 确认
status: expired
owner: pm
decided_on: 2026-10-06
done_on: 2026-10-06
done_ref: doc:docs/audits/2026-10-06-prod-ad-account-cap-column-and-values.md
source: session:ec90bb17
verify_by: 2026-10-13
verify_how: 生产库只读查 CTS 两户上限为 120 与 30 且合计 150；迁移计划的阶梯表每一步都不超过这两个上限。
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：11-12 只读查生产库 client_meta_ad_accounts：CTS 两户每日上限现为 200 与 0.01（20000 分与 1 分），合计约 200，不是卡上的 120 与 30；看不出是后来另有授权调整还是违反 150 合计，判不了，需 PM 确认 150 合计的决定是否已被替代
---
PM 原话：两户合计每天不可超过 150，逐步把广告从个人户挪到官方户。PM 随后对 19 号窗口回「120/30」确认起点。
执行记录、账户对应关系说明、读回值、回滚办法见 done_ref 指向的审计文档；迁移计划另在迁移计划 PR 里。

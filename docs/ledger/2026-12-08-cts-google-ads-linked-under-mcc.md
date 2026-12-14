---
id: 2026-12-08-cts-google-ads-linked-under-mcc
title: CTS 谷歌广告账户已挂到 ME 代理管理账户下，ME 能读到系列了；看明早第一次自动拉数有没有写进库
status: verified
owner: agent
decided_on: 2026-12-08
done_on: 2026-12-08
done_ref: doc:docs/ledger/2026-12-08-cts-google-ads-linked-under-mcc.md
source: session:ff67b7b1
verify_by: 2026-12-09
verify_how: 查 flywheel_metrics 里 source='google_ads_pullback' 且 client_id 为 CTS 的行，键都以 ads.google 开头、日期是最近几天算成；再看 cron_run_logs 里 google-data-pullback-daily 当天那次的 summary.google_ads_synced ≥ 1。没有行就看 Render 日志搜 google-ads 找谷歌错误码。另一个填了谷歌账户号的客户这次预计仍读不到（它的账户还没挂到代理管理账户下），那一条失败不算本卡失败，但要另开卡交给负责该客户的窗口
last_checked: 2026-12-11
check_note: 挂接后连续三天自动拉数成功并写进库（每天 7 行，synced=1）
verified_ref: doc:docs/ledger/evidence/2026-12-08-cts-google-ads-linked-under-mcc--2026-12-11.md
---
403 的真原因：ME 用的代理管理账户下面一个账户都没挂，CTS 是用个人账号直接管的，所以 ME 带着代理管理账户身份去读一律被拒。
12-08 PM 同意后，从代理管理账户发了关联邀请，PM 在 CTS 账户里亲手完成本人确认后接受（程序代点会被谷歌拦掉验证窗口）。
接上后生产只读接口当场返回 CTS 的 5 个系列，名字、状态、日预算与谷歌后台一致。以后新客户要让 ME 读谷歌数据，第一步就是把它的账户挂到代理管理账户下。

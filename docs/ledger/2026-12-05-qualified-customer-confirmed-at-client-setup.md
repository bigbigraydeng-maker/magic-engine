---
id: 2026-12-05-qualified-customer-confirmed-at-client-setup
title: 合格客人怎么算，建客户档案时就要问清并登记，没过不建目标卡也不开投
status: verified
owner: agent
decided_on: 2026-12-05
source: session:7e1fb36d
verify_by: 2026-12-08
verify_how: 主干上 client-promo-readiness 门 1 表里有 T10「合格客人怎么算」一行、一页纸模板门 1 下有对应一行、me-ads-launch-flow 第 0 步指向它 → 成；改动单被关掉没合 → 不成
done_on: 2026-12-05
done_ref: commit:ffbc344e18e62974870edef295b82ab102787f39
last_checked: 2026-12-11
check_note: 主干上 T10、一页纸对应行、开投流程第 0 步指向三处都在
verified_ref: doc:docs/ledger/evidence/2026-12-05-qualified-customer-confirmed-at-client-setup--2026-12-11.md
---
PM 12-05 定：合格客人每个客户定义不同，建档时确认。本卡只改流程文档，没改任何客户数据、设置、广告或代码；本机个人 skill client-diagnosis-quote「客户接受」处另补一句指向 T10（不在仓库里）。
后续一（新版仓库 magic-engine-platform，只读看本地快照 e6f7af259，未改）：后台新增客户、客户自助注册两个建档入口都不问合格客人怎么算。
后续二：`core.ad_ledger_settings.qualified_stage_ids` 建档不必填，只能事后在广告健康页「合格口径」里改，界面默认勾着「高意向及之后（默认）」。
后续三：留空时系统静默套默认（高意向 / 方案中 / 已成交，成交一律算合格），和本条规矩不一致。
后续四：新版另起一件活——建档必问；留空显示「未确认」，不套默认。

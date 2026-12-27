---
id: 2026-12-28-new-me-target-cost-fill-three-clients
title: 新版 ME 里还在花钱却没填目标成本的客户，把目标成本补上，让广告改动判得出有没有用
status: decided
owner: pm
decided_on: 2026-12-28
source: doc:docs/ledger/evidence/2026-12-04-ads-7day-cooldown-and-target-cost-rule--2026-12-28.md
verify_by: 2027-01-11
verify_how: 只读查新版 ME 线上库。看近 7 天有花费的客户在 core.ad_health_settings 的 target_cpl，全部非空算第一条过；再看 core.ad_action_checks 里填好之后登记、已到期的核验，reason 为 no_baseline 的是 0 条算第二条过。两条都过算成；第一条有空的算不成；到期核验少于 5 条时第二条写判不了
---
接 [[2026-12-04-ads-7day-cooldown-and-target-cost-rule]]（不成），由效果核对任务提出，还没改任何设置。
猜想：规矩写了但没人补数，所以改完判不出。只改一样：把目标成本填上，广告、预算都不动。
改前：5 家在花钱，3 家空着（AIFC Academy、Aquadrop、大瑞个人 IP，最后这家现已暂停，再投前填即可）。
数字由 PM 定，agent 不估。

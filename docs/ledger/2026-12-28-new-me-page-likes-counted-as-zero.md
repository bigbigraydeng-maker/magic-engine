---
id: 2026-12-28-new-me-page-likes-counted-as-zero
title: 新版 ME 把涨粉广告的结果记成 0，改动核验因此永远判不出，要改成按新增主页赞算
status: decided
owner: agent
decided_on: 2026-12-28
source: doc:docs/ledger/evidence/2026-12-04-ads-7day-cooldown-and-target-cost-rule--2026-12-28.md
verify_by: 2027-01-11
verify_how: 只读对数。取一个目标为主页赞、近 7 天有花费的系列，新版 ME 线上库 core.ad_daily_insights 的 results 合计与脸书后台同期主页赞相差不超过 10% 算成；仍是 0 算不成；期间没有涨粉广告在投写判不了
---
接 [[2026-12-04-ads-7day-cooldown-and-target-cost-rule]]，由效果核对任务发现，还没动代码；代码在新版平台仓库，由负责那边的窗口做。
现象：三家客户的涨粉系列在每日数据里结果都是 0；其中两家去脸书后台对过，同期有赞，另一家看的是 ME 自己存的明细，也有赞。ME 的广告清单页显示是对的，错在每日数据和改动核验用的那一份。
老版 ME 已有做法可照搬：[[2026-12-09-ads-page-likes-draft-and-judge-by-follows]]。

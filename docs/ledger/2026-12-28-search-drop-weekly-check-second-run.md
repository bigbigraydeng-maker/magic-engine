---
id: 2026-12-28-search-drop-weekly-check-second-run
title: 每周谷歌点击检查和自动写稿已上线，看 1 月 4 日那轮跑得对不对
status: done
owner: agent
decided_on: 2026-12-28
source: session:3e6786d1
verify_by: 2027-01-05
verify_how: 只读新版 ME 库 core.seo_weekly_runs，plan_week=2027-01-04，去掉演示公司后每家 notes 的 search_check.state 都有值且没有 failed。再看 core.seo_page_drafts 这周的行：有真稿（draft 不为空）就逐句对客户官网，并核 spent_usd 大于 0；没有真稿就写明没有。
done_on: 2026-12-28
done_ref: doc:docs/ledger/notes/2026-12-28-fde-pipeline-window-closeout.md
---
第一份真稿出来后要告诉 Ray，再问第 3 步（系统改网站）做不做。
Verano、演示公司、测试客户是演示数据，不算。

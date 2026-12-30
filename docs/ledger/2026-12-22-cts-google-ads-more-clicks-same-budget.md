---
id: 2026-12-22-cts-google-ads-more-clicks-same-budget
title: CTS 谷歌搜索广告总预算不加，补文字、附加链接并挪预算，看一周后点击有没有变多
status: verified
owner: agent
decided_on: 2026-12-22
source: session:483c1648
verify_by: 2026-12-30
verify_how: 读本机 ~/.claude/scheduled-tasks/cts-google-ads-daily/reports/daily.csv 里 brand_search 和 tours_search 两行，取 12-23 至 12-29。算成：两行合计日均点击高于 20.1（改前 12-08 至 12-21 是 281 次除以 14 天），且合计日均花费不高于 Dropbox 谷歌广告周报改动日志 12-22 那行写的基线。csv 缺天就按有数的天算并写明缺几天，少于 5 天记未知不判。点击没涨或花费超基线时，第一步由负责 CTS 谷歌广告的窗口把团搜索日预算往回调
done_on: 2026-12-22
done_ref: doc:docs/ledger/notes/2026-12-22-cts-google-ads-more-clicks-same-budget.md
last_checked: 2026-12-31
check_note: 12-23 至 12-29 日均点击 21.6 高于 20.1，花费低于基线；只证明点击略升，询价样本太小
verified_ref: doc:docs/ledger/evidence/2026-12-22-cts-google-ads-more-clicks-same-budget--2026-12-31.md
---
改前最大的一组广告只有 5 条标题，一条附加链接都没带；现在是 15 条标题、4 条描述，另加 6 条链接和 5 条短句。
品牌词用不满的日预算挪一部分给团搜索，两个系列合计不变。
同日官网联系表单补上谷歌和脸书的点击编号（chinatravel 仓库 343 号单），以后这类询价能认出来源。

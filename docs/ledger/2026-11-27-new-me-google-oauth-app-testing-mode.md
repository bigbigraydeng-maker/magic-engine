---
id: 2026-11-27-new-me-google-oauth-app-testing-mode
title: 新版 ME 接谷歌数据——ReelsMate 11-27 已接上谷歌分析和搜索后台，等 11-28 凌晨首次同步后核报表
status: done
owner: agent
decided_on: 2026-11-27
source: session:cd91e481
verify_by: 2026-11-29
verify_how: 打开 portal.magicengine.com.au 切到 ReelsMate →「报表」，看 Search Console 和 Google Analytics 两个标签是否从「待同步」变成「已同步」，且「网站流量」「搜索表现」有数字（可以是很小的数）——都有算成；仍是待同步算不成，第一步查新版 ME 的每日快照任务（app/metrics/snapshot.py，每天新西兰时间 3 点后排队）当天有没有跑、谷歌那一行写了什么错
done_on: 2026-11-27
done_ref: doc:docs/ledger/notes/2026-11-27-new-me-google-oauth-app-testing-mode.md
---
详细记录（原卡正文，隐去项目编号、广告账户号和个人邮箱后原样）在 doc:docs/ledger/notes/2026-11-27-new-me-google-oauth-app-testing-mode.md；未隐去的原文在本机 docs/clients/_ledger-private-notes/ 同名文件，新记录请追加到本机那份。
11-28 原窗口补的核对办法：对客户 magic-engine 和 ReelsMate 各看一次数据来源状态，Google Analytics 一项最近成功时间是 11-29 且状态正常 = 成；仍报无权访问 = 没成，第一步把报错原文发给 Jundong，并到谷歌云控制台确认 Analytics Data API 确实已启用。

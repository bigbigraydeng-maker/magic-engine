---
id: 2026-12-04-cts-rules-three-states-into-weekly-report
title: CTS 规矩第 2 件：三个状态、周一电话名单、回来满 1 个月放回用信跟，并进 ME 周一跟进周报（PM 12-04「排期开发」）
status: decided
owner: agent
decided_on: 2026-12-04
source: session:96dc6edf
verify_by: 2026-12-14
verify_how: 12-14 周一看 ME 跟进周报这次运行记录：①邮件里有打电话/用信跟/已订三个数和电话名单（分有反应/新填表/该补打三组）；②三个数跟本机脚本同天结果差不超过 5%；③出游回来满 30 天的客人出现在用信跟里。三条都成算成；不成先看运行记录哪一步报错。
---
排期：12-04 开工（等第 1 件 pr:4065 合并后动同一块程序），12-08 前改完上线并当场试跑一次。
规矩原文：doc:docs/clients/cts/2026-12-04-cts-crm-rules-v1.html（本机，不进仓库）。现在靠本机定时任务 cts-weekly-ops，电脑关机就不跑。
上线并核对一致后，停掉本机那条定时任务。

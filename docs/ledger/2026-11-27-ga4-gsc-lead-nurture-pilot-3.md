---
id: 2026-11-27-ga4-gsc-lead-nurture-pilot-3
title: 谷歌数据养客试点——PM 定先用自家 Magic Engine 和 ReelsMate 两家试授权 GA4/GSC，两周后看报表能不能讲出「哪里在漏客户」
status: decided
owner: agent
decided_on: 2026-11-27
source: session:cd91e481
verify_by: 2026-12-11
verify_how: 看 Magic Engine 官方和 ReelsMate 两家在新版 ME「设置→渠道」里是否都接上了谷歌分析和搜索后台（各「已接入 1」且是自己的网站），报表页两项「已同步」，并且各出过一页两周报告——两家都做到算成；任一家没做到算不成，第一步看本卡指向的本机记录卡在哪一步（没授权 / 没装代码 / 没同步 / 没发报告），把卡点报给 PM
---
PM 11-27 问「能不能引导用户授权 GA4、GSC 来监控网站健康、培养潜在用户」，结论可以，PM 回「先试 3 个」：先手动、不写代码；同日改口「试点就用 magic engine 和 reelsmate 吧」——先拿自家两个品牌跑通，不碰外部客户。
操作手册：docs/sops/2026-11-27-ga4-gsc-lead-nurture-manual-pilot.md（本机，未进仓库）。要验证两件事：客户愿不愿意授权；看完两周报告会不会想付费。
11-27 现状：ReelsMate 已接通，等首次同步；Magic Engine 官方已接入，但官网没装谷歌分析代码，官网改动单 magic-engine-dev/magic-engine-jundong-collab#35 当时未上线。
各候选网站的检查结果和两家的接入明细表（含资源编号）原文在本机 docs/clients/_ledger-private-notes/2026-11-27-ga4-gsc-lead-nurture-pilot-3.md，新记录请追加到那里。

---
id: 2026-12-25-tradeplus-au-phone-country-fix
title: 新版 ME 按客户所在国家补电话国家码，已上线并验证
status: done
owner: pm
decided_on: 2026-12-25
source: session:b081ee39
done_on: 2026-12-26
done_ref: doc:docs/ledger/evidence/2026-12-26-tradeplus-phone-country-release.md
verify_by: 2026-12-28
verify_how: 平台仓库最近一次成功部署包含提交 6d62976；部署后第一位写本地手机号的 TradePlus 网站询价客人，主电话以 +61 开头。
---
原因：网站询价等入口把本地写法的号码一律当新西兰号。
修复单是 magic-engine-platform 仓库 317 号，PM 12-26 回「上线」，当天 09:07 前部署完成（线上版本 6d62976）。没改数据库结构。
27 家客户里只有 TradePlus 会变。通话入库、订单回传、Twilio 转接号、旧系统导入仍按新西兰，另开。
12-26 09:08 用网站测试模式交一条询价（本地写法的虚构测试号），系统里主电话读回为 +61 开头。测试卡名为 TEST Magic Engine，PM 回「标上」后已标「请勿联系」并读回，不在待联系名单。

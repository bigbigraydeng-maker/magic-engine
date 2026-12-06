---
id: 2026-12-06-google-ads-execute-internal-decrease-only
title: 老版 ME 改谷歌广告的接口收紧成只有内部人员能用、只减不加；合并后才请 PM 填开发者令牌
status: decided
owner: agent
decided_on: 2026-12-06
source: session:ff67b7b1
verify_by: 2026-12-13
verify_how: 先看本卡的改动单是否已合并上线。已上线：用客户员工身份请求 google-ads/execute 应得 403；用内部账号请求重开系列或加预算应得 403 且返回 pm_only，谷歌后台无变化。PM 已填开发者令牌的，再手动跑一次每天的拉数任务，看 flywheel_metrics 有来源为 google_ads_pullback 的行、客户首页出现谷歌广告卡。未上线或令牌未填：写明卡在哪一步并报 PM，不算成
---
PM 12-06 回「做」。谷歌接进 ME 的代码 11-28 已上线（[[2026-11-28-google-ads-data-into-me]]），只差开发者令牌；令牌一填，改广告接口第一次变成真能写。
收紧前：客户自己的员工也能调用；能重开暂停的系列；能加预算两成；都不出确认卡。收紧后：只认内部人员；只能暂停、减预算（最多两成）、加排除词；重开和加钱一律拒绝，留给 PM 在谷歌后台自己做。
这一单只改这一个接口和它的测试，没碰数据库、没填任何密钥。

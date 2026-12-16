---
id: 2026-10-25-promo-adjustment-pure-functions
title: 投放每周调整先只出建议，先不接到页面
status: expired
owner: agent
decided_on: 2026-10-25
source: pr:3112
verify_by: 2026-11-01
verify_how: 定向跑投放调整测试，内容未知、实验花费未知先补数据，花费超了但目标未成熟不改处方；这张 PR 仍不接页面、接口、定时任务和数据库。
done_on: 2026-10-25
done_ref: pr:3112
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
#3087 的调整第一步只判断补数据、补执行、改处方或继续。
读不到的花费、目标、内容发布和实验累计花费先补数据；目标还没到该看的时候，不拿来改处方。
不接页面、接口、定时任务或数据库，也不动广告花费。

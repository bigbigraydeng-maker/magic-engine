---
id: 2026-12-07-tradeplus-google-ads-phase1-search-paused-tracking-preview
title: TradePlus 谷歌广告第一阶段：新搜索系列建好并暂停，新站预览版装好追踪事件
status: done
owner: pm
decided_on: 2026-12-07
source: session:277848ce
verify_by: 2026-12-14
verify_how: 谷歌广告后台新搜索系列（Search | Local + Trade | SE QLD）仍为已暂停、花费为 0；旧效果最大化系列预算没变；预览站 trade-wholesale 页点电话后页面数据层里出现 phone_click
done_on: 2026-12-07
done_ref: doc:docs/ledger/notes/2026-12-07-tradeplus-google-ads-phase1-search-paused-tracking-preview.md
last_checked: 2026-12-14
check_note: 要看谷歌广告后台（新系列是否仍暂停、花费是否 0、旧系列预算）和在预览站点电话看数据层，夜巡没有后台登录；本机谷歌日报只覆盖 CTS，查不到 TradePlus
---
网页后台建的系列，两组（本地零售 / 行业批发），开始日期 2027-01-31 且已暂停。
追踪事件写在 new-site/_build/site.js；PM 回「建」后在 hello@ 下开了 GTM（GTM-MWCRNCZJ，版本 2 已发布）和 GA4（G-3319MFE34N），build.py 填好编号，两版重建只发预览站。
GA4 实时报告收到 page_view / phone_click / sms_click / trade_account_submitted / quote_submitted，截图在 06-evidence/。谷歌条款由 PM 本人点同意。PM 回「加」后客户邮箱已加为 GA4 管理员（已生效）和 GTM 管理员（邀请待客户接受）。
开投前还卡：GA4 关键事件要 12-08 后才能标、谷歌广告转化导入（先设次要，免得改动旧系列出价）、新站未上正式域名、赠金用法留 PM 定。客户文档按约定不提交。

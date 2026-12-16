---
id: 2026-11-30-cts-ads-intraday-alert
title: CTS 脸书广告当天变差要及时提醒——本机每天 6 次只读检查，变差才推 Telegram；ME 自带的日内预警没开、且开了也没人收得到
status: done
owner: agent
decided_on: 2026-11-30
done_on: 2026-11-30
done_ref: doc:docs/ledger/2026-11-30-cts-ads-intraday-alert.md
source: session:ca3e0d15
verify_by: 2026-12-02
verify_how: 看本机定时任务 cts-ads-intraday-alert 的运行记录——12-01 应有 6 次运行且都成功；用生产库 ad_intraday_spend_samples 和 contact_touchpoints 复算当天是否命中报警线，命中的当天 Telegram 发件记录里必须有一条来源为 cts-ads-intraday-alert 的消息，没命中的当天必须没有。两样都对算成
---
PM 11-30：「今天 CTS 的 FB 广告表现数据太差了！需要有及时的提示」「我希望可以通过 Telegram 发送给我，而不是在 Claude 内提示」。
ME 自带日内预警（台账 2026-11-16-ads-predictive-early-warning-intraday）没起作用：开关全库没开；收件人只认有 FDE 权限的内部邮箱，CTS 一个都没有；花了钱零结果时每 10 分钟重发，且整份客户设置读出再写回、可能盖掉别处改动。所以没直接打开，修好它后本机任务退役，等 PM 点头再做。
报警线用 11-25 至 11-30 真实数据试过：11-27、11-28 下午和 11-30 中午会响，11-25、11-26、11-29 当天不响（11-29 由「昨天就贵」次日早上补报）。
11-30 15:17 手动试跑成功，Telegram 已发出（发件记录来源 cts-ads-intraday-alert）。

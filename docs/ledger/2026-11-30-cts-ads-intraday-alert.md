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
PM 11-30：「今天 CTS 的 FB 广告表现数据太差了！需要有及时的提示」。

现成的日内预警（台账 2026-11-16-ads-predictive-early-warning-intraday、…-telegram-fde）查实没起作用，三个原因：
1. CTS 客户设置里的开关没打开，全库没有一家打开过。
2. 收件人只认「有 FDE 权限的内部邮箱」，CTS 一个都没有（hello@ 是普通后台权限，cts-staff 子域名不算内部），打开也没人收到。
3. 花了钱还没结果时没有去重，会每 10 分钟发一次；而且每趟把整份客户设置读出来再写回去，可能盖掉别处刚改的设置（客人进展回传的设置也在里面）。
所以没有直接打开它，先用本机任务顶上。修好 ME 那套后本机任务退役，等 PM 点头再做。

报警线用 11-25 至 11-30 的真实数据试过：会在 11-27、11-28 下午和 11-30 中午响，11-25、11-26、11-29 当天不响（11-29 由「昨天就贵」那条在第二天早上补报）。

---
id: 2026-12-01-reelsmate-ads-dm-to-landing-registration
title: ReelsMate 广告从「私信」改成「去落地页提交登记」（PM 12-01 定方向）；落地页、追踪、登记接手三样没做好之前不建广告
status: decided
owner: pm
decided_on: 2026-12-01
source: session:cdf6277e
verify_how: 开投前读回三样：①广告落地页在 reelsmate.co.nz 上能打开、手机上第一屏就能填登记；②用测试数据登记一次，Meta 数据集里 reelsmate.co.nz 收到且只收到一次「提交登记」事件，同时通知邮件和 ME 客人列表各有这条；③ME 推广计划是「网站登记」目标、PM 已点名批。任一不符算没准备好
---
PM 12-01 原话：「我们的广告，我想调整一下，从私信模式改成直接去落地页提交登记的形式」，随后定：「先让他们登记吧。等我们准备好了，我们再对外开放……我们就 link 到这个页面」。取代 2026-11-30-reelsmate-wave2-nz-only 的私信形式；只投新西兰、中文界面仍有效；不再等 Meta 私信审核，「主页管理员」条件（MAGICE-0031）以后再加。
12-01 只读核实：登记只发邮件、不进新版 ME（无网站表单接入）；11-14 到 11-27 真登记 8 条、邮件里都没回信；官网没有 Meta 追踪，账户共用数据集近 7 天只收到 magicengine.co.nz；ME 已支持网站登记目标（sales + SUBMIT_APPLICATION）。
候补名单单独做成 reelsmate.co.nz/zh/waitlist/，PM 看预览回「可以」，12-01 已上线（俊东先把线上两版推回 main 再合；reelsmate-site PR 1、2）。测试登记一条：页面成功、hello@ 收到邮件；Meta 记到 1 条浏览器 + 1 条服务器副本的 SubmitApplication（延迟约 30–40 分钟，是否自动去重待开投后核对登记数）。
待 PM 定：候补名单页保持一个联系方式还是跟俊东的首页一样邮箱电话都必填（俊东：跟进两样都要）；登记谁来联系；/signup 关不关。未做：登记进新版 ME、Telegram 提醒、广告。

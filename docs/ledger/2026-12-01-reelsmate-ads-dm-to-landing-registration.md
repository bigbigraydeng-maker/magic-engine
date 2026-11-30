---
id: 2026-12-01-reelsmate-ads-dm-to-landing-registration
title: ReelsMate 广告从「私信」改成「去落地页提交登记」（PM 12-01 定方向）；落地页、追踪、登记接手三样没做好之前不建广告
status: decided
owner: pm
decided_on: 2026-12-01
source: session:cdf6277e
verify_how: 开投前读回三样：①广告落地页在 reelsmate.co.nz 上能打开、手机上第一屏就能填登记；②用测试数据登记一次，Meta 数据集里 reelsmate.co.nz 收到且只收到一次「提交登记」事件，同时通知邮件和 ME 客人列表各有这条；③ME 推广计划是「网站登记」目标、PM 已点名批。任一不符算没准备好
---
PM 12-01 原话：「我们的广告，我想调整一下，从私信模式改成直接去落地页提交登记的形式」。取代 2026-11-30-reelsmate-wave2-nz-only 里的私信形式；「只投新西兰、只投中文界面」仍有效。
12-01 只读核实：中文官网已有候补名单表单（在整页最下面，必填「想做一条什么视频」），登记只发邮件，不进新版 ME；ReelsMate 在 ME 里没有网站表单接入。11-14 到 11-27（新西兰时间）收到真登记 8 条、测试 1 条，邮件线程里都没有回信（电话或微信有没有联系过没法证明）。
官网没有 Meta 追踪；现用广告账户只有一个共用数据集，近 7 天只收到 magicengine.co.nz 的数据。隐私政策只写了 Google Analytics，加 Meta 追踪要同时改。
ME 已支持网站登记目标（ads.create 的 sales + SUBMIT_APPLICATION）。改成登记后，不再等 Meta 私信审核；「主页管理员」条件（MAGICE-0031）降为以后再加。
PM 12-01 再定：「先让他们登记吧。等我们准备好了，我们再对外开放……把那个页面丰富一下，好好设计一下，我们就 link 到这个页面」。候补名单原来只是首页最下面一段，做成单独的 /zh/waitlist/，广告链到它；预览已出、未上线（magic-engine-dev/reelsmate-site PR 1，草稿）。
上线前待 PM 定：登记谁来联系。另：reelsmate.co.nz/signup 现在任何人都能注册，与「准备好再对外开放」不一致，待 PM 定关不关。
PM 12-01 看预览回「可以」。上线前核对停住、没有部署：线上最近两版（988fbc3、3f90583）不在 GitHub，首页表单已改成邮箱电话都必填；直接部署会盖掉。等 Jundong 把这两版推上来，合好再上线。部署 reelsmate-site 前一律先比对线上版本号和 main。

# 2026-11-27-new-me-google-oauth-app-testing-mode · 详细记录

原是台账卡正文，2026-11-28 因超出卡片格式（正文≤5行、不写账户号）搬到这里，项目编号、广告账户号、个人邮箱和一处花费金额已隐去并标了〔〕，其余未改；未隐去的原文在本机 docs/clients/_ledger-private-notes/2026-11-27-new-me-google-oauth-app-testing-mode.md。卡片：docs/ledger/2026-11-27-new-me-google-oauth-app-testing-mode.md

PM 11-27 在考虑「帮客户装谷歌分析 / 代码管理器 / 搜索后台，授权进 ME 看报表」这条获客思路，选 ReelsMate 做第一个测试。

核实结果：新版 ME（magic-engine-platform）10 月已做好 GA4 / Search Console / Google Ads / 商家资料的接入，客户后台「设置→渠道」可自助授权，报表页能显示。ReelsMate 官网已装 GA4（G-JGYZ7SB4XM），没装代码管理器。

过程中修掉的两个卡点（都由 Jundong 在 11-27 改好）：
1. 谷歌应用（Google Cloud 项目 〔项目编号见本机原文〕，Jundong 个人账号 〔Jundong 个人谷歌账号〕 下）原来是测试状态，任何账号授权都 403 → 已改正式发布，仍未经谷歌验证，授权时要点「高级→继续」。
2. 授权后跳回旧网址 me2.cloud02.top（已停用，404）→ 已改成 portal.magicengine.com.au，同意页显示名也变成 magicengine.com.au。

11-27 21:12 / 21:13 用 〔PM 个人谷歌账号〕 授权（hello@magicengine.cloud 下没有 ReelsMate 的谷歌分析），只勾选了 ReelsMate 自己的两项：谷歌分析 properties/563983329、搜索后台 sc-domain:reelsmate.co.nz。连接器列表已复核。报表页两项显示「待同步」，等每日快照首次跑。

发现但没处理的问题：
- 选择框默认把账号下所有网站全勾上（这次是 17 个谷歌分析、13 个搜索后台，含 CTS、Oztop、NAL、HBay 等别的客户）。FDE 手快点「接入所选」就会把别家数据挂到这个客户名下，应改成默认不勾。→ PM 11-27 回「改」，已开改动单 magic-engine-dev/magic-engine-platform#172（只有一项时才默认勾，多于一项全不勾），未合并、未上线。
- ReelsMate 报表的 Meta 广告一栏列出了 EV Expo 的广告计划（花费金额见本机原文），因为两家共用同一个广告账户 〔广告账户号见本机原文〕，ReelsMate 的花费和线索被算错了。
  PM 11-27 回「改」后核实：系统只认得「通过 ME 建的广告」归哪个客户（core.ad_sources，ReelsMate 那条来源是「视频广告」）；EV Expo 的 13 个广告计划来源都是「其他」（不是 ME 建的），系统不知道它们归谁。所以不能简单按「ME 建的才算」——那样 EV Expo 会变成 0。要做成「ME 建的自动归属 + 运营在后台把其他广告计划指给某个客户」，连后台设置一起做，约 1–2 天，已停下问 PM。PM 11-27 回「先放着」——没写代码，等 PM 再提。另发现 ReelsMate 的「我的广告」里能看到并暂停 EV Expo 的广告计划（can_pause=true），共用账户时客户端操作也没隔开。
- 谷歌应用仍挂在 Jundong 个人账号下、未经谷歌验证；给真客户大规模用之前要提交审核，并考虑转到公司账号。
- 两版 ME 都没有自动安装谷歌代码管理器的功能。

2026-11-28 追加：ME 与 ReelsMate 的谷歌分析同步都报「读取 GA4 报告：无权访问」，列网站用的 Admin 接口正常、读报表的 Data 接口被拒，最可能是项目 〔项目编号见本机原文〕 未启用 Google Analytics Data API（未亲眼确认：PM 账号看不到该项目）。搜索后台不受影响（ReelsMate 已有数）。已从 hello@ 发邮件请 Jundong 把 〔PM 个人谷歌账号〕、hello@magicengine.cloud 加为项目所有者并启用该接口；等他回复。

2026-11-28 下午追加：Jundong 11-28 早上约 8 点（新西兰时间）回信说 Google Analytics Data API 已启用，并把 〔PM 个人谷歌账号〕 和 hello@ 加成了项目 Owner（邀请要 PM 本人点接受）。ME 里 11-28 凌晨 3:00 那次同步仍报「读取 GA4 报告：无权访问」，但那是在启用之前。下一次同步是 11-29 凌晨 3:00，所以 verify_by 从 11-28 改到 11-29。核对办法补一条：对客户 magic-engine 和 ReelsMate 各看一次数据来源状态，Google Analytics 一项的最近成功时间是 11-29 且状态正常 = 成；仍报无权访问 = 没成，第一步把报错原文发给 Jundong，并到谷歌云控制台确认 Analytics Data API 在项目 〔项目编号见本机原文〕 里确实是启用状态。日历：2026-11-29 09:00「看一下谷歌分析的数据进 Magic Engine 了没有」，日历只是提醒，到期核对归台账夜巡（本卡 11-28 仍只在本机、未进仓库，夜巡读不读得到没有核实）。

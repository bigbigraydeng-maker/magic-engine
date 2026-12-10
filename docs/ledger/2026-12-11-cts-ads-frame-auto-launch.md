---
id: 2026-12-11-cts-ads-frame-auto-launch
title: CTS 脸书广告框内全自动开投：agent 起草暂停草稿→独立审核 agent 过关才自动开投→Telegram 告知、回「撤」即停→第 1/3/7 天自动抓数
status: decided
owner: pm
decided_on: 2026-12-10
source: session:10f05139
verify_by: 2026-12-18
verify_how: 合并上线并完成三件上线后设置（CTS 审核配置一行、框内起草钥匙、Inngest 后台 Sync）后，在老版 ME 查 CTS 第一条走新入口的草稿：①flywheel_actions 有 ads.frame_review_receipt，逐项 pass/fail 写清楚、producer 和 reviewer 不同；②PASS 的那条有 ads.frame_launch_receipt outcome=live，开投卡批准人是「客户框常设授权」、spend 回执 basis=frame_review_pass；③FAIL 的没有开投卡、Meta 里仍暂停、PM 收到一行 Telegram；④开投后第 1 天有 ads.frame_launch_readout。任何一条不对：把 CTS 的 client_frame.ads_review 那行改成 require_approval（自动开投立刻停），再找开发。
---
PM 本窗口原话：问「审核 agent 过了就自动开投花钱（每月 5,000 框内），AI 也能自己起草广告，对吗？」，PM 回「直接投」（2026-12-10 23:58 NZDT）。来源是 12-10 晚 171 号窗口 PM 说「删除"我确认"的流程，走自动化！发布之前，需要有 Agent 去审核发布的内容质量，发布之后有 agent 去抓数据」。
做法：新入口只认 ads:frame-launch 专用钥匙，只能建全新单组暂停草稿；审核 agent 逐项查价格日期对官网、每人双人同住、无倒计时、无日本团、落地页在客户域名带 UTM、黑名单素材、每帧有 logo、奇异鸟无翅膀、无别家牌子；任何一项不是 pass 就不开投。只有这个入口建的草稿会自动开投，计划日上限、追踪十道检查照旧。
没放宽：加钱、挪钱、改框、多组草稿、加进已有系列仍要人；原有「人点开投卡」那条路不变；审核配置读不到 = 不开投。
搬到新版 ME 要带走：见 docs/ledger/notes/2026-12-11-cts-ads-frame-auto-launch--carry-to-new-me.md。
上线记录（2026-12-11 01:10–01:20Z）：合并提交 21c8832；CTS 审核配置行 0b4942f2 已写（每月给谷歌和 YouTube 预留 3,600）；框行去掉「新开任何广告先问」；钥匙 f5002c94（2027-03-09 过期）；Inngest 131 个函数；本机监听首跑 exit 0。首条真草稿（暖受众，每天 20）01:17Z 被 Meta 拒：三个受众池状态 441 还在重算，没建、没花钱。线上代码只读算出本月预计约 6,651 NZD，超过 5,000，受众好了审核也会拦。要不要放宽 12 月或等 1 月，等 PM 回话。

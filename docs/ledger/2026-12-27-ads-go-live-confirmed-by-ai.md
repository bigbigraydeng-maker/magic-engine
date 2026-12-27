---
id: 2026-12-27-ads-go-live-confirmed-by-ai
title: 广告开投不再要 PM 点确认，检查全过后由 AI 负责开
status: decided
owner: pm
decided_on: 2026-12-27
source: doc:docs/ledger/2026-12-11-cts-ads-frame-auto-launch.md
verify_by: 2026-12-31
verify_how: 查第一条由 AI 开的广告，确认审批人是「客户框常设授权」、理由里写了依据、开投回执 basis=agent_go_live，且广告平台读回只开了这一份；任何一项对不上就把客户的 client_frame.ads_review 改回 require_approval；读不到 = cannot_check
---
PM 2026-12-27 原话：「这个设计非常反人性，不需要我再点头确认， AI Agent 负责」。
做法：开投卡还在，用来留记录和跑检查，但可以由 AI 确认。每次只开点名的那一份，建好草稿不会自动触发开投。
保留：付款、追踪十道检查、计划的每天总上限、卡片时效。另加：单条每天上限、24 小时最多开几条、价格日期对官网、禁用字、黑名单素材。
没放宽：加钱、挪钱、加进已有系列、多组草稿仍要人；新素材先给 PM 看这条规矩仍在，AI 开投时要写明依据。没有自动算：每月跨渠道总额，这里只有每天总上限，月度由负责的 AI 开投前自己核。
怎么停：把客户的 client_frame.ads 或 client_frame.ads_review 改成 require_approval，立刻回到人点。

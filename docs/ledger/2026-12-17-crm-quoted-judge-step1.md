---
id: 2026-12-17-crm-quoted-judge-step1
title: 已报价客人「该不该追」的只读判断第一步已写好，空跑只出名单不发信（PM 12-17 回「做」）
status: decided
owner: agent
decided_on: 2026-12-17
source: session:96dc6edf
verify_by: 2026-12-24
verify_how: 12-24 查 PM 看过这份名单后有没有回「扩」或「不扩」；没回就写「PM 未表态」，不自己放行。名单每天自动出还没建，建之前这里只算「代码有了」。
---
接 2026-12-17-cts-quoted-second-followup-21-sent。判断规则固定在 skill cts-lead-followup-judge，代码在 followup-progress/quoted-judge.ts，只读、不调大模型、不发信。
- 真实数据只读试跑：149 位已报价客人里 29 位可追、66 位交员工、45 位暂停；员工那 66 位里 32 位是来回聊过的，该打电话。
- 没做：每天自动出名单、起草信、读原话用大模型（要花钱，要 PM 另点头）。

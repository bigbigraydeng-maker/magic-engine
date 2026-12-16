---
id: 2026-12-15-image-post-ai-review
title: 图文可以如实记「AI 审过」（只给开了开关的客户）；「几条片等 AI 审」不再算广告素材
status: verified
owner: agent
decided_on: 2026-12-15
source: session:2567514d
verify_by: 2026-12-20
done_on: 2026-12-15
done_ref: pr:4264
verify_how: ①等 AI 审的那批图文提交后，读老版 ME 库 social_plans 的 plan_data.review_meta，新记录的 reviewer_role 是 ai-agent、检查项是 AI、带 ai_review（审核 agent、出片 agent、审核时间、提交账号、内容指纹），没有一条写成 HUMAN。②下个整点 daily-plan-auto-publish 的 auto_authorize 里这些方案是已放行或已排队，不是被跳过。③社媒早报的等审条数等于库里 in_review 且不是 asset_only 的条数。
last_checked: 2026-12-16
check_note: ①②③ 12-16 已核；第一条 AI 审过的图文真排进 Facebook 要到 12-23，另开卡 2026-12-16-ai-reviewed-image-first-fb-schedule
verified_ref: doc:docs/ledger/evidence/2026-12-15-image-post-ai-review--2026-12-16.md
---
做法：审图文的接口加 approve_ai，跟短视频那套（2026-12-12-factory-ai-review-approval）同一个客户开关、同一套报名规则。只能批「过」；审核和出片同名、开关没开、缺项、方案版本不对、日子过了、真人已经判过，都拦；真人退回的内容没改就重新保存方案，也照样拦。页面上写「AI 审过」。
记录绑文案、链接和图片编号：查到有图文原地改过字、方案版本号没变，只认版本号会让旧的「审过」继续算数。真人审的记录没改，仍只认版本号。旧记录不动。
边界：服务器分不清请求来自哪个窗口，两个 agent 名和审核时间是申报的。关掉开关只停新的 AI 批准，已批的不收回。一份方案排好几天、其中有过了日子还没审的，AI 补不了那一天，整份会停住等人（现在排着的都是一份一天）。真人退回的内容如果原样搬进一个新的推广活动，系统认不出来，审核 agent 自己要看有没有被退过。
谁定的：169 号窗口按 PM 12-11、12-12 的话派的活，代码按 PM 12-10 常设授权。按 §11：频率 中 / IMPACT 高 / 收入 中 → P2，12-19 前上线。

---
id: 2026-12-12-factory-ai-review-approval
title: 视频工厂加「AI 审过」的批准方式（只给开了开关的客户，先 CTS）
status: decided
owner: agent
decided_on: 2026-12-12
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-15
verify_how: 上线并给 CTS 打开开关后，让独立审核 agent 走一条有排期的片子；成 = 工单 approved、review_ref.approval_source 是 ai_review、记了审核 agent 和时间、没有 checklist_human，并且之后正常传成脸书草稿
---
PM 12-12 经小助理窗口：「8 条 AI 审过的短视频。想办法去改掉，不要老让我来审，让 Agent 自己来审」。
做法：审核接口加 approve_ai；检查结果记在 checklist_ai（judge=AI），绝不写 checklist_human；记审核 agent、出片 agent、审核时间、排期日、提交账号。配乐「听过没人声」这一项不让 AI 打勾，改由系统查真人签过的曲库。传草稿和转公开两道复查都认这种回执。YouTube 那道仍只认真人。
边界：服务器分不清请求来自哪个窗口，出片和审核两个 agent 名是申报的；排期日也是申报的（这些单子库里没写排期）。
开关：clients.factory_config.ai_review.enabled = true；关掉就停止新的 AI 批准。

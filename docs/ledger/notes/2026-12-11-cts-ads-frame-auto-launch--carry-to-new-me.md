# 框内广告全自动开投 —— 搬到新版 ME 要带走什么

① **它解决什么**：客户框里 AI 可以自己做的时候，广告从起草到开投不用人点；开投前有一个不同角色的审核 agent 把关，开投后有数据 agent 回头看。

② **规则全在纯函数里，可原样搬**：`src/lib/ads-strategy/frame-launch/review-checks.ts`（价格/日期对官网、价格写法、禁用字、禁投产品、落地域名、UTM、黑名单素材、草稿形状、生产者≠审核者）、`review-vision.ts` 里的 `parseFrameAnswers` / `visionChecks`（看图结论由代码判，不由模型判）、`receipts.ts` 的 `receiptLaunchBlock`、`readout.ts` 的 `summarise`。

③ **客户差异全在配置里，不在代码里**：`client_automation_policies` 一行，`action_key = client_frame.ads_review`，metadata 字段：landing_domains / utm_required / price_wording / forbidden_phrases / banned_products / blocked_asset_ids / logo_description / visual_rules / max_daily_budget / currency。新版 ME 对应「客户常设授权 + 品牌规范」，同样字段照搬。

④ **三张回执的格式**（新版要能读老数据）：`ads.frame_review_receipt.v1`（verdict、draftHash、producer、reviewer、checks[]、dryRun）、`ads.frame_launch_receipt.v1`（outcome：live / held / blocked_by_review / not_reviewed / would_launch / blocked_precheck）、`ads.frame_launch_readout.v1`（day 1/3/7、resultType、spend、results、costPerResult）。

⑤ **老版专属、新版要换的**：开投走老版的 go-live 卡 + `executeConfirmedGoLive`（新版换成 ads.go_live + 常设授权）；钥匙是老版 client_api_keys 的 `ads:frame-launch`；Telegram 走老版服务器的运维机器人；「撤」由 PM 电脑上的本机定时任务读收信记录后调老版撤回入口。

⑥ **不能丢的闸**：只有框内入口建的草稿能自动开投；回执绑草稿内容指纹、24 小时过期、试跑回执不能开投；框或审核配置不是 auto_approve 立即停；计划日上限和追踪十道检查不绕过。

⑦ **新版没点头不开工**：这份只是清单，搬迁要等新版负责人排期。

---
id: 2026-12-06-cts-meta-act-within-frame
title: CTS 脸书广告每天 10 点巡检升级成「发现白花钱 → 走老版 ME 当场暂停或减预算 20%（只减不加钱）→ 读回 → 记改动日志 → Telegram 带编号告知，回「撤」改回并降成只报」
status: verified
owner: agent
decided_on: 2026-12-06
done_on: 2026-12-06
done_ref: doc:docs/ledger/2026-12-06-cts-meta-act-within-frame.md
source: session:b679b6df
verify_by: 2026-12-09
verify_how: 看本机定时任务 cts-ads-intraday-alert 的运行记录，12-07 到 12-09 每天 10 点那次都要成功（不是额度用完那种失败）；再看它的 state.json：每个动作编号都要有改前、改后和读回结果，并且在 Dropbox「脸书广告改动日志」里有对应一行、在 Telegram 发件记录里有来源为 cts-ads-intraday-alert 的一条。没有动作的日子，用 Meta 只读按任务里的 P / C 规则复算，应该真的没命中。三天都对算成；有任何动作没读回就算不成
last_checked: 2026-12-11
check_note: 三天 10 点都跑成、复算确实没命中；动手那条路这三天没走到
verified_ref: doc:docs/ledger/evidence/2026-12-06-cts-meta-act-within-frame--2026-12-11.md
---
PM 12-06：「meta 广告也照这样做」（照谷歌每日巡检，台账 2026-12-06-cts-google-ads-search-reshuffle 那条线）。框 = 只减不加钱；加预算、开投、新广告、改受众、关多组系列、删除、付款只报。
走 ME 的路径：广告健康页「先全停」（只限一个系列只有一个组时）和成绩单「调预算 → 减到这个数」，都出确认卡，再由任务在 ME 确认卡页代点确认；Meta 工具只读。
已知缺口：①按组减预算要 ME 里有一条生效中的增长目标；12-06 核实 CTS 有一条生效的（自然搜索那条），所以不会被卡，但动作会记在那条目标名下，12 月广告目标仍是草稿；②撤回暂停 / 降预算时，ME 的加钱闸只认 PM 本人，任务做不到就推 Ads Manager 直达链接请 PM 自己点。
12-04 晚到 12-05 全天这个任务 7 次 / 天全部失败，原因是 Claude 每周额度用完（不是任务本身的错），12-05 晚 10 点额度恢复。

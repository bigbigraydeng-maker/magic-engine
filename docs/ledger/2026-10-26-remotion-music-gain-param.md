---
id: 2026-10-26-remotion-music-gain-param
title: 出片模板加一个「音乐增益」参数，让偏轻的配乐能按工单放大，Tale 兵马俑片的音量可以从偏轻调到和其他成片一致
status: expired
owner: agent
decided_on: 2026-10-26
source: session:450208a3
verify_by: 2026-10-30
verify_how: 合并并更新出片机后，用同一份 Tale 兵马俑参数加 musicGain 提一张新工单（需 PM 回「插」），成片实测响度在 -17 到 -15 LUFS、真峰值低于 -1 dBFS，且不加该参数的旧工单响度不变，才算成
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
74 号要求 Tale 兵马俑片（实测 -22.2 LUFS，比其他 CTS 成片轻 6 到 8 分贝）另出一版响度约 -16；模板此前没有音量参数。
本机用最终代码渲染验证：增益 1.9 得 -16.6 LUFS、真峰值 -1.6 dBFS；不传该参数结果与原来一致。
工厂整条链路（新工单 → 出片机 → 待审）要等 PR 合并、出片机更新、PM 回「插」后才能当场跑，所以本卡先记为决定，不算做完。

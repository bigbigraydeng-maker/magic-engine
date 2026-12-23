---
id: 2026-12-08-fb-reel-readback-recovery
title: Facebook Reel 发完回读失败时留下 Meta 原话；中途断掉的单按本地已有的视频号直接核对，同一条工单绝不第二次上传
status: done
owner: agent
decided_on: 2026-12-08
source: session:2567514d
verify_by: 2026-12-12
verify_how: 看三件事。①改动单合并并上线；没合 → 盖章「还没合」，不翻 failed。②上线后每小时 05 分那一轮跑过之后，content_work_orders 里 09b5101a、255e5fd7 两条各自变成：status=published 且 published_ref.video_state 是 DRAFT 或 PUBLISHED（核对成功），或 status=publish_failed 且 reject_reason 以「中断恢复:」开头、写明为什么交人（核对不了）；还停在旧原因「上次发布中途中断…」= 没跑到，盖章不翻状态。③两条都没有第二次上传：publish_attempts 不超过 3，Facebook 主页上同一条片没有第二个 Reel；凡是查询出错留下的原因都带 Meta code / subcode，且不含任何钥匙。三件都对才 verified。
done_on: 2026-12-08
done_ref: pr:4133
last_checked: 2026-12-23
check_note: 12-23 读库：09b5101a、255e5fd7 两条都是 published、video_state=DRAFT，publish_attempts 各 2（不超 3），视频号各只对应一条；Facebook 主页上有没有第二个 Reel 没核到（要登录看主页），故不翻 verified
---
起因：12-07 到 12-08 02:05（UTC）Facebook 回读接连报 400，旧代码只记「回读失败」，没留 Meta 原话，事后查不出原因；中途断掉的单还会去「最近公开 Reel 列表」里找，而草稿根本不在那个列表里。
改法：判断规则写成纯函数（reel-readback.ts，不读库不联网）；恢复只按本地已存的视频号读一次，核对是本页发的、描述里有本单标记，再记成草稿或公开；查询出错和「确实不是这条」分开处理。
这次修好上线前，09b5101a 和后面卡住的几条一律不碰；上线后由恢复路径自己跑。草稿模式和公开开关不动。搬到新版要带走什么：doc:docs/ledger/notes/2026-12-08-fb-reel-readback-recovery--carry-to-new-me.md
按 §11：频率 高 / IMPACT 高（社媒发布第 4 站）/ 收入 中 → P0。风险 A 级（不可逆副作用：防重发）。

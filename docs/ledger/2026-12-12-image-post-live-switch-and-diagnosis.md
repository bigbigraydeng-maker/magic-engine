---
id: 2026-12-12-image-post-live-switch-and-diagnosis
title: 图文自动发不再只靠 Render 开关——每轮运行记录写明真发开关的实际状态，客户设置可单独打开系统授权的真发
status: verified
owner: agent
decided_on: 2026-12-12
done_on: 2026-12-12
done_ref: commit:2877f7e05a9fb8efa23a367c89b0e48902bffcf9
source: session:2567514d
client: CTS Tours NZ
decided_by: PM 12-12 20:14 本人在小助理窗口打字「上面 cts 没有发出来的原因需要修改，为什么一定要通过 chrome 发？？？？」，统筹 169 转来，164 在小助理窗口记录里核过是本人消息
verify_by: 2026-12-15
verify_how: 看三件事。①改动单合并上线后，cron_run_logs 里 daily-plan-auto-publish 最新一轮的 summary 有 live_switch 一栏（live_set、live_strict_true、live_loose_true、live_length、clients_set）；没有这一栏 = 盖章「还没上线」，不翻 failed。②live_switch 说明了 Render 上那项的实际情况：没设、正好是 true、还是多了空格/大写/引号，把结论写进 check_note。③CTS 的 publishing_calendar_config.image_post_live_publish 只在 PM 本人回话后才写；写了以后，下一轮 CTS 系统授权的记录 mode=live、live_via=client_switch，daily_plan_auto_publish_attempts 里有 post_id；还没写 = 盖章「开关等 PM」，不翻 failed。
check_note: 按卡上三项逐项读库核对全部对上
last_checked: 2026-12-15
verified_ref: doc:docs/ledger/evidence/2026-12-12-image-post-live-switch-and-diagnosis--2026-12-15.md
---
起因：PM 12-12 原话见 decided_by。12-12 16:00、19:30 两条 CTS 图文和 18:17 上海那条 Reel 没发出去：服务器自动发一直是演练，实际靠 PM 的 Chrome 手动发，而 Chrome 里老版 ME 退出了登录。状态接口只回「演练」，说不出为什么。
做法：每轮运行记录和状态接口多一栏 live_switch，写 Render 上真发开关设没设、是不是正好 true、去掉空格引号和大小写后是不是 true、有几个字，以及名单设没设，不带任何值。客户设置加 image_post_live_publish（enabled 加 basis，读法跟 image_post_auto_authorize 一样）：客户常设授权开着、总闸没拉时，全局开关或这个客户开关任一开着，系统授权就真发，每条发前再读一次。人批的授权照旧要全局开关加名单。
开关现状：代码这张单不打开任何客户开关；CTS 那项 12-12 晚已按 PM 本人 21:29 回的「开」写上，22:20 那一轮起真发（live_via=client_switch）。错过钟点顺延是另一张单。刹车：IMAGE_POST_AUTO_AUTHORIZE_OFF 设任意值，或删掉客户设置里那一项。
搬到新版要带走什么：客户真发开关就是新版常设规则里「可真发」一项（带依据、可撤、总闸能拉）；live_switch 诊断照搬到新版发布任务的运行记录里。
按 §11：频率 高（每天图文）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（碰发布）。

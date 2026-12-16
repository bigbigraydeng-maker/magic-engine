---
id: 2026-12-12-image-post-late-slot-same-day
title: 图文到点没发出去，当天晚上 9 点前自动顺延到 20 分钟后再发，不再直接作废；来不及的照旧进每天 7:25 那条「要人处理」
status: done
owner: agent
decided_on: 2026-12-12
done_on: 2026-12-12
done_ref: commit:c8fe481303f07cf4c7e1a1b357ee96629b952ecb
source: session:2567514d
client: CTS Tours NZ
decided_by: PM 12-12 20:14 本人在小助理窗口打字「上面 cts 没有发出来的原因需要修改，为什么一定要通过 chrome 发？？？？」，统筹 169 转来要求「错过钟点的帖子不能悄悄作废：当天还来得及就顺延，来不及的进要人看的清单」，164 在小助理窗口记录里核过是本人消息
verify_by: 2026-12-16
verify_how: 看三件事。①改动单合并上线后，cron_run_logs 里 daily-plan-auto-publish 的记录出现过 moved_to（演练模式下是 would_publish 带 moved_to，真发模式下是 published 带 moved_to）；一直没有错过钟点的帖子就写「没碰到，不算失败」，不翻 failed。②真发模式下顺延发出的那条，daily_plan_auto_publish_attempts 有 post_id，Facebook 主页上那条的发布时间就是 moved_to 那个钟点。③missed_window 只出现在晚上 9 点后才轮到、或日期已过的帖子上；晚上 9 点前出现 missed_window = 翻 failed 并开改动单。
last_checked: 2026-12-16
check_note: 只读查了 Supabase 连接器能看到的 5 个库（ChinaTravel、rh-control-room、CrazyContent、magic-engine-platform-prod、magic-network），都没有 cron_run_logs 表，生产运行记录读不到，判不了（不是不成）；没碰到错过钟点的帖子也无法确认
---
起因：12-12 16:00、19:30 两条 CTS 图文到点没发。服务器每小时那一轮遇到「钟点已过」或「离钟点不到 15 分钟」的帖子，一律记成错过、再也不发，只在第二天 7:25 那条消息里让人去手动补。
做法：当天的帖子错过钟点时，挪到「现在起至少 20 分钟后的第一个整 5 分钟」，当天晚上 9 点为止；新钟点照样过全部发布闸，「同一客户两条图文至少隔 3 小时」也按新钟点算，撞上就这一天不发、下个整点再试。日期已过、或当天挪到 9 点以后的，照旧记错过，进 7:25 那条「要人处理」，说法改成「当天晚上 9 点前也没能顺延发出」。每条记录多一栏 moved_to 写挪到几点。
不做：不打开任何客户真发开关；不补发 12-12 晚积下的 3 条；不挪别的帖子给它让位（间隔闸撞上就是不发）。
搬到新版要带走什么：「错过钟点当天顺延」这条规则（20 分钟、整 5 分钟、最晚 21:00、过间隔闸）就是新版发布排期规则里的一项，照搬成纯函数；运行记录的 moved_to 一栏照搬。
按 §11：频率 高（每天图文）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（碰发布）。

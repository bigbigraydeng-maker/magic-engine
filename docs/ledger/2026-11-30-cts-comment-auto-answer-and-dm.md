---
id: 2026-11-30-cts-comment-auto-answer-and-dm
title: CTS 脸书主页留言改成机器自己回，并给留言的人发一条私信；投诉、退款、改订单仍只留给人
status: done
owner: agent
decided_on: 2026-11-30
source: session:5fbfc52b
verify_by: 2026-12-04
verify_how: 数据库加列后把 CTS 调到演练。下一轮每小时任务在 cron_run_logs（job_name 为 social-comment-autoreply）里状态是 completed，汇总里出现 auto_answer 的演练计数；再用重算按钮算一次，返回的演练表给 PM 看过。到期那天列还没加上，就写明卡在哪一步、是谁在等谁，不算成
done_on: 2026-11-30
done_ref: pr:4012
---
PM 11-30 先后回「不用发我，这个类似 AI 客服一样，自己回复可以吗」「做」，并要求留言的人都发私信好进 CRM。起因：近 30 天 35 条留言机器只回 3 条，30 条留给人、无人处理。
改动加三档开关（关 / 演练 / 开），默认关，合并后行为不变；顺序是合并 → 加列 → 演练给 PM 看 → PM 说开。两次都要 PM 本人的话。
同时修了私信通道：旧接口从没发成过（全库 152 条留言私信 0 条），改用 Meta 现行做法，失败原因落在那一行上。
当场试跑做不了：演练要等数据库加列，所以这张卡只验「第一轮演练跑成」。打开之后的两步（第一条真回复、头 7 天逐条复看）记在 2026-11-30-comment-auto-answer-followups 里。子牙、魏征两位审过，意见与处理写在改动单里。

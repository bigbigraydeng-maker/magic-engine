---
id: 2026-12-01-cts-comment-auto-answer-live-and-daily-audit
title: CTS 脸书留言自动回复已打开，每天早上有本机任务抽查机器回了什么；带价格的私信第一次真发被 Meta 拒了，原因还没查清
status: verified
owner: agent
decided_on: 2026-12-01
source: session:5fbfc52b
verify_by: 2026-12-08
verify_how: 五样都只读。一、查 social_comment_config，CTS 的 auto_answer_mode 仍是 live，不是就写明被改成什么、哪天改的。二、看本机 ~/.claude/state/cts-comment-audit/runs.log，12-02 到 12-08 每天有一行，缺哪天写哪天。三、查 social_comment_engagements 里 12-01 之后 guardrail_flags 含 auto_answer 且有 public_reply_id 的行，公开回复文字里没有价格数字，category 没有 complaint；不足 5 行就写明样本不够判。四、带价格的私信：同一时间段 private_reply_text 含 NZD 且 private_reply_sent 为真的行数，和 error_message 以 dm 开头的行数，各写出来；前者为 0 且后者有新增，就写明价格私信仍发不出去，判不成。五、12-01 发成的 3 条私信在 conversation_messages 里有没有对应的记录（正文以 Hi, thanks for 开头、sent_at 在 12-01 06:12 UTC 前后两分钟内），有几条写几条
done_on: 2026-12-01
done_ref: pr:4034
last_checked: 2026-12-11
check_note: 开关仍是 live；5 条公开回复无价格无投诉类；价格私信发成 1 条、之后无新被拒；日查缺 12-05 一天
verified_ref: doc:docs/ledger/evidence/2026-12-01-cts-comment-auto-answer-live-and-daily-audit--2026-12-11.md
---
PM 12-01 晚上回「开留言」。19:11（新西兰时间）在后台把 CTS 调到「开」并查库确认；从这时起每小时那一轮对新留言真回、真发私信，投诉、退款、改订单和说自己订单出问题的仍只留给人。
随后对 7 天内、演练时已有打算的 4 条留言真发了一次：私信发成 3 条（全库第一次有私信发成），公开回复 2 条，没有失败的行。
其中问单人房差价的那条，带价格的私信被 Meta 拒收，只回「参数无效」，官方错误码表里查不到这个编号。程序按设计改发一句公开回复请对方私信我们，没有说「已私信你」。带价格的私信至今试过 1 次、发成 0 次，原因没查清：程序只存了 Meta 的短报错。
每天早上 9:20 左右，本机任务「CTS 脸书留言自动回复日查」只读查一遍：投诉类没人接、机器回错、私信没发成、卡住的行，有才用评价回复机器人提醒 PM。建好当场试跑一次：读到 29 行，报出上面那 1 条，发信成功。
没做：把 Meta 拒收私信的完整原因记下来（等 PM 点头）。没核成：发成的私信有没有进 ME 的对话记录，要等下一轮每小时同步，放在判据第五样。

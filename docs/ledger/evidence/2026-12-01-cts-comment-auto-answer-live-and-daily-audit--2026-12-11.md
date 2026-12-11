# 证据 · 2026-12-01-cts-comment-auto-answer-live-and-daily-audit · 2026-12-11
fetched_at: 2026-12-11T21:35:13+1300
查了什么：判据五样，全部只读。
一、social_comment_config 里 CTS 的 auto_answer_mode=live（最后改动 12-01 06:11 UTC）。
二、本机 runs.log：12-02、12-03、12-04、12-06、12-07、12-08 每天有记录；缺 12-05。12-09 到 12-11 也都有。
三、12-01 之后带 auto_answer 且有公开回复的行 5 条（达到 5 条样本线）：公开回复里没有价格数字，没有 complaint 类。
四、带价格（NZD）的私信发成 1 条；dm 开头的被拒行只有 12-01 开开关当晚那 1 条，之后没有新增。
五、12-01 发成的 3 条私信在 conversation_messages 里有 3 条对应记录。
来源/命令：select social_comment_config / social_comment_engagements / conversation_messages；cat ~/.claude/state/cts-comment-audit/runs.log。
结论：成。开关仍开、回复没越线、价格私信已能发出；日查缺 12-05 一天。

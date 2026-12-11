# 证据 · 2026-12-04-cts-comment-audit-watches-unanswered-dm-replies · 2026-12-11
fetched_at: 2026-12-11T13:54:28+13:00
查了什么：本机日查 runs.log；生产库里机器私信之后客人回话的对话；reported.json。
数字：runs.log 的 daily 行 12-06 到 12-11 每天一行且带 dm_reply_waiting；缺 12-05。机器发过私信的对话 15 个，其中客人回过话的 2 个：一个超过 24 小时没人回，已在 reported_dm_replies 里；另一个 12-10 15:02 回话，12-11 09:27 那次日查时不足 24 小时，不算漏。
注意：已报过的那个对话，到取数时对话记录里主页仍没有回复（客人 12-03 凌晨回话，约 8 天）。
来源/命令：~/.claude/state/cts-comment-audit/；Supabase 只读查 conversation_messages / social_comment_engagements。
结论：成。该报的 1 条报了，没有漏报；12-05 那天没跑。

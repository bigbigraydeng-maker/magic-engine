---
id: 2026-12-04-cts-comment-audit-watches-unanswered-dm-replies
title: CTS 脸书留言每天日查多看一项：客人回了机器发的私信、超过一天主页没人接，就提醒 PM
status: verified
owner: agent
decided_on: 2026-12-04
source: session:5fbfc52b
verify_by: 2026-12-11
verify_how: 只读。一看本机 ~/.claude/state/cts-comment-audit/runs.log，12-05 到 12-11 每天应有一行 daily 且带 dm_reply_waiting 字样，缺哪天写哪天。二查生产库 conversation_messages，找出机器私信发出后客人回了话、超过 24 小时主页没有再发消息的对话，逐条对同目录 reported.json 里的 reported_dm_replies，有对话没被报过就算漏。这一周一条这样的对话都没出现，写明没有样本，不算成
done_on: 2026-12-04
done_ref: doc:docs/ledger/notes/2026-12-04-cts-comment-audit-watches-unanswered-dm-replies.md
last_checked: 2026-12-11
check_note: 该报的 1 条报了、无漏报；缺 12-05 一天；那位客人对话记录里仍没人回
verified_ref: doc:docs/ledger/evidence/2026-12-04-cts-comment-audit-watches-unanswered-dm-replies--2026-12-11.md
---
PM 12-04 晚回「加回话」。起因：12-03 凌晨一位客人回了机器发的私信，43 小时主页没人回；每天日查只看留言那张表，看不到私信之后的对话，漏了。
改的是本机定时任务「CTS 脸书留言自动回复日查」的说明，不动仓库代码：多一条只读查询，找机器私信之后客人回了话、超过 24 小时主页没再发消息的对话，有就用「评价回复」机器人提醒。
同一位客人同一条回话只报一次；客人之后又回、还是没人接，会再报。提醒里引用客人原话和原留言链接，不写客人名字。
日查照旧只读：不回留言、不回私信、不改任何数据。谁来回客人不在这张卡里，仍是 CTS 同事在 Meta Business Suite 收件箱里回。
当场试跑结果和查法见 done_ref 指向的记录。

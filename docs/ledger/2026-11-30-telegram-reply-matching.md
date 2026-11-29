---
id: 2026-11-30-telegram-reply-matching
title: Telegram 收信程序能看懂 PM 回的是哪个窗口的问题
status: done
owner: agent
decided_on: 2026-11-30
source: session:468f2711
done_on: 2026-11-30
done_ref: doc:docs/ledger/notes/2026-11-30-telegram-reply-matching.md
verify_by: 2026-12-04
verify_how: 看本机 ~/.claude/channels/telegram 的 outbox.jsonl、inbox.jsonl、dispatcher.log；PM 的短回话对到正确问题、同词多问时先反问、邮N 只回固定确认且邮件助理下次运行处理到
---
PM 回「修」批准。改动都在本机（不在仓库）：收信程序能把 PM 的短回话对到发问的窗口。
未验证：PM 手机上真实回话走完整链路。详细记录在 doc:docs/ledger/notes/2026-11-30-telegram-reply-matching.md。

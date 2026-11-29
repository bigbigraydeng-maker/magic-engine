---
id: 2026-11-30-telegram-reply-matching
title: Telegram 收信程序能看懂 PM 回的是哪个窗口的问题
status: done
owner: agent
decided_on: 2026-11-30
source: session:468f2711
verify_by: 2026-12-04
verify_how: 看本机 ~/.claude/channels/telegram 的 outbox.jsonl、inbox.jsonl、dispatcher.log；PM 的短回话对到正确问题、同词多问时先反问、邮N 只回固定确认且邮件助理下次运行处理到
---
PM 回「修」批准。起因：149 号窗口问「回拟就行」，后台收信程序看不到那条问题，没办。
改动都在本机（不在仓库）：发信脚本记下每条发出的消息和来源窗口；收信带上引用消息编号；
处理时把最近 48 小时的问题一起交给后台会话对号；邮N 开头的回话留给邮件助理。
改前备份在同目录 backup-20261130/。试跑：三种情况用假发信、只读模式通过；真实通知发出并记录成功。
未验证：PM 手机上真实回话走完整链路。

---
id: 2026-12-18-crm-recording-download-messenger-echo
title: CRM 通话录音能下回来、员工 Messenger 回复进时间线（#4330）
status: done
owner: pm
decided_on: 2026-12-18
source: issue:4330
verify_by: 2026-12-22
verify_how: 合并后看两件事：① telephony 里仍卡在 pending_download 的通话，recording_attempts 会涨、能下到私有桶（不要求开 AI 分析）；②员工用手机或 Business Suite 回 Messenger，该会话几分钟内出现出站消息（前提是 Page 已订 message_echoes）；「我们回复过」触点仍由每小时同步按真人判据写。
done_on: 2026-12-18
done_ref: pr:4333
last_checked: 2026-12-23
check_note: 12-23 读库：通话 556 已下载，仍有 1 条 10-12 的 pending_download 尝试次数仍为 0（合并五天）；12-19 后消息表有出站 252 条但全库无渠道字段，分不清是不是 Messenger 回声。连续两次判不了，交 PM 看那 1 条和 Page 是否订了 message_echoes
---
P2：关掉 AI 分析时也先把 Twilio 录音拉下来，补扫会拾取 analysis 关着的线路上积压的 pending_download。
P3：Webhook 处理 message_echoes，落 outbound 消息；回声分不出真人和 Meta AI，不写「我们回复过」触点。
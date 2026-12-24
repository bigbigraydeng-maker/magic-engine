---
id: 2026-12-24-crm-who-follows-up-ai-reads-record-7day-trial
title: 客人现在该谁跟，改由 AI 读完整段往来判断（邮件、电话、聊天、备注、Newsletter），CTS 先只列名单试 7 天，每天最多 0.5 美元
status: decided
owner: agent
decided_on: 2026-12-24
source: session:47c2f6b4
verify_by: 2026-12-31
verify_how: 只读核 cron_run_logs 里 crm-ai-handback：①每天新西兰 07:40 有一行、没有失败；②每行 ai.usd 不超过 0.5，handed 全是 would，没有 written；③抽 10 位对原记录，AI 判归自己跟的没有在等回复、报过价或说过不要的人；④名单给 PM 看过、挑出的错记了几处。没打开开关就写卡在哪，不算失败
---
PM 12-24 嫌认词规则复杂，认可「改简单」，要求算进 Newsletter 和电话分析；看过三封样稿后回「可以，开始」。
替换 2026-12-24-crm-ai-handback-rule-and-hourly-stopline 里的认词判断；开关、每小时停线、换手记录沿用。
代码 src/lib/crm/ai-takeover/handback*.ts。每位读两遍，不一致留给员工；没有新动静不重复读。
打开 live 的前提：PM 看过名单点头；转回 AI 的客人由哪封信跟进已改好；停线认得出 CRM 信发出几小时内的员工亲笔信。

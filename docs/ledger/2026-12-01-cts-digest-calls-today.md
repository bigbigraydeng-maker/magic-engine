---
id: 2026-12-01-cts-digest-calls-today
title: CTS 每天早上 7 点的咨询邮件最上面加「今天约好要打电话的客人」
status: done
owner: agent
decided_on: 2026-12-01
source: session:96dc6edf
verify_by: 2026-12-02
verify_how: 12-02 早上 7 点后看发信回执和 CTS 收到的邮件：①最上面有「Calls booked for today」一段。②人数和 CRM 到期日历当天的回电对得上（扣掉已打过、说不去、别再联系的）。③回执里有 callbacks_today 数字。算成：三件都对。不成时第一步：把回执原文发给 PM，回滚本次改动单。
done_on: 2026-12-01
done_ref: pr:4025
---
PM 12-01：员工还没有看日历的习惯。内容来自员工手动记一笔时排上的回电时间；读不出来时邮件照发并写明去看日历。
上线前只读试跑（真实数据，不发信）：11-29 能列出当天 2 位约好的客人；12-01 当天为 0（员工没有记约今天的回电）。

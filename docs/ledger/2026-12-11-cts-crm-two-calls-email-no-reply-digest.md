---
id: 2026-12-11-cts-crm-two-calls-email-no-reply-digest
title: CTS 跟进：两通没接才交 AI；邮件没回音提醒员工；每天早报列出今天要跟的人
status: done
owner: claude
decided_on: 2026-12-11
source: session:70fc3f5a
client: CTS Tours NZ
verify_by: 2026-12-14
verify_how: ①试判准确率：12-18 查 contact_touchpoints.metadata->'ai_handoff_feedback' 里 correct=true 的占比和打分条数，不到 20 条就再等一周。②合并上线、CTS 设置 min_calls_before_ai=2 之后，看 12-13 早上 info@ctstours.co.nz 收到的早报有「Follow up today」一段（Second call due / Our email, no reply 两组有名字和链接）；查库确认只打过一通没接的新客人，两天内没有被 AI 接走（contact_automation_events 里没有 ai_takeover_on）。不成：先看那天早报运行回执里的 followups 字段是不是 null。
---

PM 2026-12-11 在 CRM 漏斗窗口定的分工方案 v0.4（`docs/clients/cts/2026-12-11-cts-human-ai-handoff-plan.md`，本机），回「做」。这一单做了其中三件：

1. **两通没接才交给 AI**：自动发目录的「打了没接通」规则加一个按客户设的数 `min_calls_before_ai`（默认 1，别的客户不变）。CTS 设 2：只打了一通没接，两天内留给员工打第二通；两天没人再打才交 AI。一小时内连拨算一通。
2. **员工名单上说清楚**：只打过没接的新客人写「打过 N 通没接 —— 换个时段再打一次」；我们发了邮件（报价、行程）3 天客人没回，写「我们 N 天前发了邮件，客人一直没回 —— 打个电话问问」。PM 定：报价没回音只提醒员工，AI 不替员工发信。
3. **每天早报加「Follow up today」**：发 info@ctstours.co.nz 的早报列出该打第二通的、邮件没回音的、昨天交给 AI / 交回员工的人（只写名字和后台链接）。读失败时信里明说。

4. **AI 听完通话试判「留给员工 / 交给 AI」，只判不动**：客人开口说过话的电话，CRM 通话卡片上多一行「AI 试判」和「对 / 不对」两个按钮，员工打分记在这通电话上。判断只用已有的通话分析，不另花钱；不会把任何客人转走。用过去 30 天真实通话试判（只读）：交给 AI 8 通、留给员工 46 通、拿不准留给员工 41 通、没开口不判 156 通。一周后数员工打的对错，准确率够了再问 PM 要不要开。

搬到新版 ME 要带走：`min_calls_before_ai` 这个客户设置、两条名单提示的判据（segments 的 followUp）、早报那一段的三组名单口径。

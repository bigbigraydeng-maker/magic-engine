# 早信「48 小时内还没人联系的广告客人」：搬到新版 ME 要带走什么

台账卡：`docs/ledger/2026-12-13-cts-enquiry-daily-first-call-48h.md`

- 规则是纯函数：`src/lib/crm/enquiry-daily-followups.ts` 的 `followupsToday`（第一段 `firstCall`）。输入是客人和触点，输出名单，不读库。
- 客户可调的只有一个数：等待窗口 `FIRST_CALL_HOURS`（现在 48）。新版里应放进客户的「新客人跟进节奏」配置，不写死。
- 「广告客人」现在等于「最近一次留资是 Facebook 表单」。新版要按各客户接的广告表单渠道来定，不是只认 Facebook。
- 「没人联系」依赖 CRM 名单的分段判法；新版要先有同等的分段，再接这一段。
- 收件人没有变：仍是早信原来那张写在代码里的收件人表。

# 倒计时信自动起草：搬到新版 ME 要带走什么

台账卡：`docs/ledger/2026-12-15-cts-countdown-letter-autodraft-built-switch-off.md`

- 代码在 `src/lib/messaging/letters/draft/`：`select.ts`（哪封缺正文、照哪几封写）、`checks.ts`（草稿检查）、`prompt.ts`（给模型的指令）、`run.ts`（一个客户的一轮）、`prod.ts`（接库和模型）。前四个不读库，可以原样搬。
- 开关在客户配置 `leads_config.letter_autodraft`：`mode`（off / dry_run / live，没写就是关）、`max_per_run`、`horizon_days`。新版里放进客户的发信设置。
- 核心规矩要带走：草稿只许照「人登记过的信」写；同一个发信日没有人写的信就不起草；机器草稿不当样板；存成停用，放行仍是人的事。
- 定时任务 `crm-letter-autodraft` 每天早上跑一次，也可以按事件 `crm/letter.autodraft.requested` 单跑一个客户；回执在运行记录里，只有编号、结果和字数，没有正文和人名。
- 没搬的：感谢信（没有排期）、每个发信日的第一封（要有出处的当月内容，仍由人写）。

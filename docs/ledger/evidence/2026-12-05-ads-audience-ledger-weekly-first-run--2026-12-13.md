# 证据 · 2026-12-05-ads-audience-ledger-weekly-first-run · 2026-12-13
fetched_at: 2026-12-13T21:37:22+1300（新西兰）
查了什么：cron_run_logs 里 ads-audience-weekly-proposal 12-07 08:30 那次；代码里结尾句
数字（带样本量、两边取数状态）：UTC 12-06 19:30 一条，completed，trigger=cron，CTS 行 ok=true、dry_run=false、delivery=sent、message_chars=2731。结尾句由 formatWeeklyMessage 固定放在最后一行。delivery=sent 是 Telegram 接口收下的回执；没有打开 PM 手机核对
来源/命令：Supabase 只读查 cron_run_logs；src/lib/ads-strategy/audience-ledger/weekly-proposal.ts
结论：成，第一次自动运行推出去了

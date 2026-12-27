# 证据 · 2026-12-26-newsletter-pause-live-release-old · 2026-12-27
fetched_at: 2026-12-27T21:35+1300
查了什么：老版 ME 正式库 cron_run_logs（job_name=mailchimp-conversation-pause）最近一条，以及 clients.leads_config.newsletter_pause。
数字：最近一条 12-26 18:51 UTC，status=completed，processed=62，failed_count=0，summary.dry_run=false；added 47 位全部 write=written；released 15 位全部 write=written；foreign_quiet 里留下 1 位（卡上写明因以前说过不感兴趣按规则保留，15+1=16）。leads_config.newsletter_pause 现为 mode=live、release_old=[]。
来源/命令：只读 SQL（cron_run_logs、clients）。
结论：成。非试跑、无失败、旧标记 15 位放回、release_old 已清空。

# 证据 · 2026-12-12-image-post-live-switch-and-diagnosis · 2026-12-15
fetched_at: 2026-12-15T21:50+13:00
查了什么：cron_run_logs 里 daily-plan-auto-publish 最新一轮（12-15 08:20 UTC）；CTS clients.publishing_calendar_config.image_post_live_publish；daily_plan_auto_publish_attempts。
数字：summary.live_switch 存在：live_set=true、live_strict_true=false、live_loose_true=true、live_length=4（Render 上那项有空格或引号/大小写，不是严格的 true），clients_set=false。CTS 客户开关 enabled=true。记录里 mode=live、live_via=client_switch。12-12 09:00 UTC 之后 16 条 attempts，16 条都有 post_id，最新 12-14 11:21 UTC。
结论：成（诊断栏上线、客户开关真发、有 post_id 回执）。附注：全局开关值不是严格 true，靠客户开关生效。

# 证据 · 2026-12-13-reel-face-check-client-switch · 2026-12-15
fetched_at: 2026-12-15T21:50+13:00
查了什么：老版 ME 库 clients 表 CTS 一行 publishing_calendar_config.reel_auto_authorize.face_check；cron_run_logs 里 reel-scheduled-go-public 最近一轮。
数字：库里 enforce=false 且 basis 非空；最近一轮（12-15 08:02 UTC）summary.standing[0].face_check 为 enforced=false，依据与库里一致；整份 summary 不含 face_hold；failures 为空。
face_waiver：本轮没有遇到有脸待授权的片（卡正文已写明），不算不成。
结论：成

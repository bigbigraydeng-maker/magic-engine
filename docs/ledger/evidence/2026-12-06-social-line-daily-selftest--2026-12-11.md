# 证据 · 2026-12-06-social-line-daily-selftest · 2026-12-11
fetched_at: 2026-12-11T21:35:13+1300
查了什么：老版 ME 库 cron_run_logs job_name=social-line-selftest，以及本机 Telegram 收信记录。
数字：部署后第一个新西兰 07:25（12-07）起，12-07 到 12-11 每天一行 completed，delivery=sent，by_design.read_only=true；line 以「社媒自测：」开头，写了 6 站和四个平台各一个短词；最新一行四个平台 basis 都是 system_records_only。
PM 是否收到：服务器记 sent；同一收件名单推出的广告线自测，PM 12-09 早上直接在 Telegram 回复过，说明这条通道到得了他手机。社媒这一行没有单独向他确认。
来源/命令：select cron_run_logs；grep inbox.jsonl。
结论：成。

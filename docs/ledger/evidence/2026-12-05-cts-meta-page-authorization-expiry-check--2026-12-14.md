# 证据 · 2026-12-05-cts-meta-page-authorization-expiry-check · 2026-12-14
fetched_at: 2026-12-14T09:45:00+13:00
查了什么：记录上的到期时间（2026-12-07 13:28 新西兰）之后，存下来的主页授权还能不能用。只读老版 ME 库，没去 Facebook 那头实测。
①Story：判据写的 12-08 早上那条没有发，但原因不是授权。那一周的 Story 没人点授权（authorized_fingerprint 为空，尝试 0 次）。Story 自动授权 12-09 打开后，12-09 08:40 起发出 19 条，19 条都有 Facebook 回执，最近一条 12-14 08:40。
②评论自动回复：到期后跑 164 轮，公开回复 10 条、私信 15 条，最近一次公开回复 12-13 15:01。
③表单客人：到期后跑 328 轮，失败 0 轮，一直有新客人进来，最近一个 12-14 09:25。
连接那一行状态 active，没有报错。
到期日是怎么来的：src/app/api/auth/facebook/callback/route.ts 的 TOKEN_LIFETIME_DAYS，连接时自己写的「60 天后」，注释写明主页授权不按它断。
来源/命令：select story_items；cron_run_logs（social-comment-autoreply、meta-leads-sync）；platform_oauth_connections 只取状态和日期。
结论：成。授权到期后照常能用。

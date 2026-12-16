# 证据 · 2026-12-07-visual-api-login-check-first · 2026-12-14
fetched_at: 2026-12-14T21:36+13:00
查了什么：线上不登录向视觉接口发空请求
数字（带样本量、两边取数状态）：video 401、avatar 401、upload 401（image 仍是 400，queue 405，均不在本卡判据）；3089 在 12-11、12-14 巡检没有再报鉴权漏洞；改动单 4116 已于 12-10 UTC 合并
来源/命令：curl -X POST -d '{}' https://app.magicengine.com.au/api/visual/video ；gh pr view 4116；gh issue view 3089
结论：成：video 空请求回 401

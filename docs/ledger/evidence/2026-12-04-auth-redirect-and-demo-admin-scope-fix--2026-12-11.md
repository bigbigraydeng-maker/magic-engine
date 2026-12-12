# 证据 · 2026-12-04-auth-redirect-and-demo-admin-scope-fix · 2026-12-11
fetched_at: 2026-12-11T13:54:28+13:00
查了什么：不登录请求线上跳转接口，带反斜杠外站参数。
数字：1 次请求，HTTP 200，返回 redirect 为 /dashboard。判据写明一次即可判。提交 e031816d1 在 origin/main 上。
来源/命令：curl 'https://app.magicengine.com.au/api/auth/session-route?next=%2F%5Cevil.com'
结论：成。外站参数被挡下。本次没有复查同卡的 4 个管理员接口（判据不含）。

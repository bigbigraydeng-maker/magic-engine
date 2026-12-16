---
id: 2026-12-04-auth-redirect-and-demo-admin-scope-fix
title: 登录后被带去外站的漏洞堵上了，演示管理员也看不到全部客户的待办、改不了共享爆款库
status: verified
owner: agent
decided_on: 2026-12-04
source: session:0405af70
verify_by: 2026-12-11
verify_how: 上线后不用登录打开 https://app.magicengine.com.au/api/auth/session-route?next=%2F%5Cevil.com ，返回的 redirect 是 /dashboard 算成；还是 /\evil.com 算不成（没上线或没生效）。一次即可判。
done_on: 2026-12-04
done_ref: commit:e031816d1fd1dcaf1c7c0fa650fdea5e6d286620
last_checked: 2026-12-11
check_note: 线上带外站参数请求跳转接口，返回 /dashboard
verified_ref: doc:docs/ledger/evidence/2026-12-04-auth-redirect-and-demo-admin-scope-fix--2026-12-11.md
---
取代 9 月三张没合的旧单 #2129（跳转外站）、#2027（今日待办接口）、#2441（爆款库最后两个接口），从 12-04 主干重做；旧单关不关由 PM 定。
跳转：13 处登录相关页面/接口共用 `src/lib/auth/safe-internal-path.ts`。权限：4 个接口改成只放全局管理员。
#1969（收回匿名访客的表级授权）12-04 只读核过生产库：309 张表全开行级保护，没有对外开着的口子；218 张表还挂着用不上的残留授权，且新建表会自动再给。收不收要改生产库，等 PM 回话，本卡不含。

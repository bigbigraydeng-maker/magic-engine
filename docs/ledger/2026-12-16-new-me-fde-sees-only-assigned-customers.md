---
id: 2026-12-16-new-me-fde-sees-only-assigned-customers
title: 新版 ME 加 FDE 权限：FDE 只看得到管理员分配给他的客户，页面和接口都挡
status: decided
owner: agent
decided_on: 2026-12-16
source: session:1366953e
verify_by: 2026-12-23
verify_how: 上线后用一个测试 FDE 账号真登录：客户列表只出现分配的客户；把网址或请求里的客户编号换成别家被拒；收回分配后什么都看不到；管理员照旧看全部。三项全过算成，任一项能看到别家客户算不成
---
改动单 magic-engine-dev/magic-engine-platform 第 254 号（含新表，留 PM 本人合并；合并后要手动部署，PM 回「上线」才部署）。
做法：后台原有但没人用的「成员」角色改作 FDE，新加一张「FDE 负责哪些客户」的表；管理员在后台「成员」页添加 FDE、勾选负责客户。
独立审查查出 1 个严重 + 2 个中等问题，已修并补测试；FDE 暂时不能用 Claude 连接器和第一方应用单点登录（故意关着）。
PM 12-16 定：超级管理员只有 Ray 和 Jundong（线上管理员正好是 Ray 两个账号 + Jundong，不用改）；其他 FDE 一律由管理员明确分配客户；到了单个客户里暂时不再细分权限。

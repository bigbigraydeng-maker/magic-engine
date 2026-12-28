---
id: 2026-12-28-db-role-grants-stay-revoked
title: 新版 ME 部署不再把收回的表权限加回来，过几次部署再核一次
status: done
owner: agent
decided_on: 2026-12-28
source: session:3e6786d1
verify_by: 2027-01-11
verify_how: 先确认 12-28 之后部署过（/api/version 的提交号已变）。再用 has_table_privilege 只读查 me_app 对受保护表的权限，与迁移 0194 里的清单逐张一致，登录凭证、登录记录、验证码、连接器授权六张表仍是无任何权限。全一致算成。
done_on: 2026-12-28
done_ref: doc:docs/ledger/notes/2026-12-28-fde-pipeline-window-closeout.md
---
12-28 核过一次，53 张一致。新加的表要自己在迁移里写授权。

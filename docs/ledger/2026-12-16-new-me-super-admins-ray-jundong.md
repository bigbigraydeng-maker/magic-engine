---
id: 2026-12-16-new-me-super-admins-ray-jundong
title: 新版 ME 超级管理员只有 Ray 和 Jundong，其他 FDE 一律明确分配客户，客户内部暂不细分权限
status: verified
owner: agent
decided_on: 2026-12-16
source: session:1366953e
done_on: 2026-12-16
done_ref: pr:4299
verify_by: 2026-12-23
verify_how: 只读查新版 ME 正式库 Magic Engine 租户：管理员（owner 除系统账号外、admin）只有 Ray 两个账号和 Jundong；新加的 FDE 都是 member 角色且只在 fde_assignments 里有分配的客户。都对算成，多出别的管理员算不成
check_note: 12-23 只读查正式库：管理员只有 Ray 两账号和 Jundong，3 个 member 各有分配
last_checked: 2026-12-23
verified_ref: doc:docs/ledger/evidence/2026-12-16-new-me-super-admins-ray-jundong--2026-12-23.md
---
PM 12-16 原话：「你做一个超级管理员，我和 jundong；然后其他的 FDE 都是要明确分配客户，到了客户层面，暂时不需要再分权限」。
12-16 只读核对：线上管理员正好是 Ray 两个账号 + Jundong，另有一个 freeai.co.nz 的系统建库账号（owner），没改任何数据。
做法随改动单 magic-engine-dev/magic-engine-platform 第 254 号上线，见卡 2026-12-16-new-me-fde-sees-only-assigned-customers。

# 证据 · 2026-12-16-new-me-super-admins-ray-jundong · 2026-12-23
fetched_at: 2026-12-23T22:50+13:00
查了什么：新版 ME 正式库（只读）租户级成员的角色，及 fde_assignments 分配数。
数字：租户级 admin 共 3 个账号 = Ray 两个邮箱（gmail 与 magicengine.cloud 各一）+ Jundong 一个；owner 1 个是系统建库账号；member 3 个（magicengine.cloud），每人 fde_assignments 各 1 条客户分配；管理员本人分配数 0。
来源/命令：mcp supabase execute_sql（BEGIN READ ONLY）查 core.memberships join core.users、core.fde_assignments。
结论：成。管理员只有 Ray 两个账号和 Jundong，新加 FDE 都是 member 且有明确分配。

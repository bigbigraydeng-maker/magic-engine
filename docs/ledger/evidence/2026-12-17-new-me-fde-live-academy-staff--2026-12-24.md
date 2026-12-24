# 证据 · 2026-12-17-new-me-fde-live-academy-staff · 2026-12-24
fetched_at: 2026-12-24T21:35:03+1300
查了什么：新版 ME 正式库（magic-engine-platform-prod）只读查询，不输出邮箱。
数字：core.fde_assignments 全表只有 3 行，对应 Cari Cai、Mia Chen、Simon Cao，各 1 行，客户都是 Magic Academy；三人在 core.memberships 里各 1 行，role 都是 member；三人 email_verified_at 都有值（Simon 12-17、Mia 和 Cari 12-18，UTC），说明三人都真登录过并验证了邮箱。
来源/命令：BEGIN READ ONLY; select ... from core.fde_assignments join core.users join core.customers / core.memberships; COMMIT;
结论：成。卡上三项都对，三人已用过。

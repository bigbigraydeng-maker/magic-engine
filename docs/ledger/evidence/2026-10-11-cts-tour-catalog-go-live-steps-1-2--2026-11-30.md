# 证据 · 2026-10-11-cts-tour-catalog-go-live-steps-1-2 · 2026-11-30
fetched_at: 2026-11-30T22:57:00+13:00
查了什么：线上未登录访问、正式库团目录表的权限、上线时团数据是否为 0、改动单状态。
数字（带样本量、两边取数状态）：app.magicengine.com.au 上 CTS 团目录接口 5 条（根、export、site-diff、changes、publish）未登录均返回 401。正式库 tour_catalog 开头的表 11 张，行级权限全部开启；匿名与普通登录角色对 11 张表的读写删权限均为无；策略 11 条全部只给 service_role。团数据现为 34 条（后续读入所致）；最早一条团与最早一条班期的创建时间为 10-10 13:30 UTC，修改记录里此前无任何写入，晚于改动单 2439 合并时间 10-10 13:01 UTC，即上线那一刻团数据为 0。改动单 2439、2446 均已合并。
来源/命令：curl；Supabase 只读 SQL（pg_class、pg_policies、has_table_privilege、min(created_at)）。
结论：成，401、11 张表权限保护、匿名零权限成立；团数据 0 条按创建时间回推成立。

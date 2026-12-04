---
id: 2026-12-03-crm-v2-shell-admin-only-stage1
title: CRM 新版外壳第一阶段：新顶栏、栏目标签、管理页，只给 ME 内部管理员看，员工界面不变
status: decided
owner: agent
decided_on: 2026-12-03
source: session:96dc6edf
verify_by: 2026-12-10
verify_how: PR 合并上线后，用内部管理员账号打开任一客户的 CRM，应看到新顶栏（今天先联系 / 全部客人 / AI 写的信 / 订单和付款 / 统计 / 消息 / 管理）；用客户员工账号打开应与以前完全一样。两边都对才算成
---
PM 12-03 定：先给管理员看，客户员工以后按客户逐个开（第二阶段）。
开关在 `src/lib/crm/workspace-shell-v2.ts` 的 `isCrmV2Enabled`；第一阶段只认邮件模板探针返回的 canEditSettings（全局管理员）。
第二阶段只需在同一探针里多返回一个按客户配置的开关，不用改外壳。不在范围：抽屉三大按钮、更多分组、回复切换、记一笔、手机版。

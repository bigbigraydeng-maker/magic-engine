---
id: 2026-12-22-crm-fixed-copy-batch-release
title: CRM 增加固定文案批量放行入口，发信仍走现有门禁
status: decided
owner: agent
decided_on: 2026-12-22
source: issue:4350
verify_by: 2026-12-24
verify_how: 打开任一客户的 CRM 固定文案页，粘贴测试名单能预览；未勾选不能发。定向测试覆盖幂等编号、429 不中断整批、频次或护栏拦截回显。不真实对外发信。
---
PM 12-22 拍板加平台通用入口：导入已审定固定纯文本，真人勾选后分批放行。
不放宽 7 天频次、拒联、退订、已订核对和滚动配额；不走跟进信页的每日筛选。

---
id: 2026-10-27-crm-returning-journey
title: CRM 回头客画出「路线」：抽屉里一条竖线，逐步标明客人做了什么、我们做了什么、沉寂了多久、为什么热（PM 要求让 CTS 员工一眼看出有多 hot）
status: expired
owner: pm
decided_on: 2026-10-27
source: session:96dc6edf
verify_by: 2026-11-03
verify_how: 部署后打开 CTS 客人 Christine Borell 的抽屉：顶部红色横幅下应有一条竖线路线——6月15日 客人填表（想选 Still deciding）、我们打电话和回私信、客人发私信；「隔了 约 4 个月」；10月8日 客人点了邮件链接；10月9日、10月24日 我们发邮件；今天 🔥 客人填表（想选 Best of china）；上面有红色小标签（主动再填表 / 点过邮件链接 / 这次选的团和上次不一样 / 我们联系过 4 次）和「上次选→这次选」一行
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
路线由纯函数 lib/crm/returning-journey 算：同一天同一方同一动作合并成一步，邮件打开和群发邮件不算，步数最多 12，超出中间省略；隔 14 天以上画间隔。
原因小标签全是从事实推出来的，没有编造分数；团名只做人话显示，不写死任何客户的团代码。
当场用 Christine 的真实记录只读试跑过一次，输出与上面描述一致。

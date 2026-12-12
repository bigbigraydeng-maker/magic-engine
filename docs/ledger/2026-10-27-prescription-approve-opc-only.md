---
id: 2026-10-27-prescription-approve-opc-only
title: 处方同意只认 OPC，起草只认 OPC 和该客户的内部负责人
status: expired
owner: agent
decided_on: 2026-10-27
source: issue:3238
verify_by: 2026-10-30
verify_how: 合并后用 OPC、该客户内部负责人、别的客户内部负责人、客户员工、未登录五种身份各打一次批准、生成、精修和贴入。只有 OPC 能过批准。客户员工和未登录四个接口都是拒绝。该客户的内部负责人能过生成、精修和贴入，过不了批准。
done_on: 2026-10-27
done_ref: pr:3244
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
同意沿用计划批准那道内部账号检查。生成、精修、贴入沿用该客户内部负责人能过的检查，不把全局管理员检查套上去。
贴入现在只有登录后的页面在调，没有单独的广告 Agent 钥匙。客户员工会被拒绝。
不改表，不写 Meta，不调开方模型。

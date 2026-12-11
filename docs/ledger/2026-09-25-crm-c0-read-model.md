---
id: 2026-09-25-crm-c0-read-model
title: CRM 升级 C0：GET /crm/contacts 加分页/筛选/搜索；无参数=老行为不变
status: expired
owner: pm
decided_on: 2026-09-25
source: session:beef24ba
verify_by: 2026-09-30
verify_how: PR 合并后 all/page.tsx 无改动仍能拿到老响应；带 ?page=1&perPage=100 调用能拿到 paged 响应；对 CTS 客户 stage=quoted 筛选人数与 Supabase Studio 上直查一致
done_on: 2026-09-25
done_ref: pr:2001
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：12-07：main上crm/contacts/route.ts仍在(最近改动e0122c797于12-04)；线上响应形状与CTS stage=quoted人数对比要登录，夜巡无登录态，判不了
---
CRM 升级 6 轮（方案 pr:2000）第一轮，DeepSeek 1 轮 $0.02，Fable 窗口出提示词 + 复审 + 修类型错。

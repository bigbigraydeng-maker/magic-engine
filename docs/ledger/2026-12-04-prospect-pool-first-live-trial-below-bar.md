---
id: 2026-12-04-prospect-pool-first-live-trial-below-bar
title: 出海找客户工具已建表上线试跑：流程走通，但搜到的多是平台网站，定时开关不开，先换搜索办法
status: failed
owner: agent
decided_on: 2026-12-04
source: session:4f56650e
verify_by: 2026-12-11
verify_how: 换搜索办法后再手动试跑，3 个搜索词里能确认至少 5 个公司自己的官网才算过；没过就不开定时开关
done_on: 2026-12-05
done_ref: pr:4086
verified_ref: doc:docs/ledger/evidence/2026-12-05-prospect-pool-search-styles-changed--2026-12-06.md
last_checked: 2026-12-06
check_note: 换搜法后重跑仍没过门槛，见新卡
---
PM 2026-12-04 回「上线」。三张表已建（只有后台服务能读写，拒收名单只增不改），定时任务已同步，开关仍关。
两次手动试跑（不写客户池）：4 个搜索词，检查 10 次，合格 0、拿不准 1，AI 回答解析错误 0，花费约 US$0.02。
检查到的不同网站里，能确认是公司自己官网的只有 1 个，最多 4 个，低于 5 个的门槛。公司名单不进公开仓库。
下一步：改搜索词和排除名单（pool/profiles/cn-export.ts），合并部署后重新试跑。

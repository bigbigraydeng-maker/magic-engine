---
id: 2026-12-06-tiktok-ads-execute-internal-decrease-only
title: 老版 ME 改 TikTok 广告的接口收紧：只许内部人员、只减不加、广告户没登记到这个客户就一律拒绝
status: decided
owner: agent
decided_on: 2026-12-06
source: session:c3ed3981
verify_by: 2026-12-13
verify_how: 先看本卡的改动单是否已由 PM 合并上线。已上线：用内部账号请求 tiktok-ads/execute 暂停任一系列应得 403 且 code 为 advertiser_not_registered（客户和 TikTok 广告户的对照表还没建）；请求重开或加预算应得 403 且 code 为 pm_only；TikTok 后台无变化。未上线：写明卡在哪一步并报 PM，不算成
---
谷歌那一单（[[2026-12-06-google-ads-execute-internal-decrease-only]]）复审时发现 TikTok 改广告接口同样的口子，而且更大：所有客户共用一把 TikTok 授权。
收紧前：客户自己的员工能调用；能重开系列、能加预算两成；广告户号直接信请求里传的，可能动到别的客户。收紧后：只认内部人员；只能暂停和减预算（整数、最多减两成）；重开和加钱一律拒绝留给 PM；广告户要先证明属于这个客户。
仓库里没有任何地方记录「哪个客户对应哪个 TikTok 广告户」，所以现在这个接口实际上全部拒绝；要用得先建这张对照表（改数据库，PM 亲手合）。
仓库里也没有任何页面或定时任务在调这个接口，这次收紧不影响现有使用。

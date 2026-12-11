---
id: 2026-11-10-distributor-apply-invite-only
title: 经销商申请改成必须有邀请码（PM 11-10「开始」）
status: expired
owner: pm
decided_on: 2026-11-10
source: session:e5aca2ac
verify_how: 上线后打开 https://app.magicengine.com.au/partner/apply （不带邀请码）：申请表顶部出现「目前仅限邀请加入」，勾了同意「提交申请」也点不了；随便填一个不存在的 8 位码提交，提示「邀请码无效」，后台经销商页没有多出记录。
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
没有已批准经销商的邀请码就不能提交申请；页面和提交接口两头都拦。邀请码就是原来的推荐码，名字统一叫「邀请码」。
第一批经销商由 PM 在后台手工添加，批准后自动拿到邀请码再往下发展；没人介绍的人看到「联系我们」。
这次同时把上一单漏合的「营销页和申请页互相打通、推荐码一路带着」补进来（PR 3745 在那次推送之前就自动合并了）。

---
id: 2026-12-11-reel-standing-auto-public
title: Reel 到点自动公开：客户开了常设授权，过闸的 Reel 不用再每周点周卡（老版 ME，先给 CTS）
status: decided
owner: agent
decided_on: 2026-12-11
source: doc:docs/ledger/2026-12-11-social-content-auto-release.md
client: CTS Tours NZ
verify_by: 2026-12-20
verify_how: 改动单合进主干、部署后去 Inngest 后台 Sync，再发一次 social/reel.scheduled_go_public.due（只演练）看回执 standing 一栏列出会授权的 Reel；PM 点头打开 CTS 开关后，查 CTS 下一条排了日子的 Reel 当天 NZ 18 点后在 Facebook 上公开，库里授权记录 authorized_by 是 system:reel-auto-authorize、状态 consumed。不成先看回执 standing 里 reason。
---
起因：Reel 每周要人在周卡上批，没人批就一直是草稿；PM 12-11 批准「按模板做、价格对官网、没敏感内容的由机器人放行，每周抽查」。A 级。
做法：客户设置 publishing_calendar_config.reel_auto_authorize = {enabled, basis} 打开后，每小时那一轮先替当天和明天的 Reel 过一遍原有的闸（审片清单、出镜授权、草稿内容一致、红线、团目录复核），过了就写一条跟周卡一样的「到点公开」授权，到点照旧再核一遍才公开。人批过的、人撤回的一律不动；总闸 REEL_AUTO_AUTHORIZE_OFF 一设，全部回到周卡，已写的系统授权到点也不认。
首评做不出追踪链接：照发，不发首评，回执标「要人看」并告警。
没做（第 3b 刀，等 #4164 合了）：素材黑名单（publish-blocklist.ts 还没进主干）、客户自己的额外审片项（如「奇异鸟没有翅膀」）。建议 3b 合了再开 CTS 开关；开开关要 PM 本人点头。
搬到新版要带走什么（7 点）：docs/ledger/notes/2026-12-11-reel-standing-auto-public--carry-to-new-me.md

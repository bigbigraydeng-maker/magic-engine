---
id: 2026-12-11-reel-standing-auto-public
title: Reel 到点自动公开：客户开了常设授权，过闸的 Reel 不用再每周点周卡（老版 ME，先给 CTS）
status: verified
owner: agent
decided_on: 2026-12-11
source: doc:docs/ledger/2026-12-11-social-content-auto-release.md
client: CTS Tours NZ
verify_by: 2026-12-20
verify_how: 改动单合进主干、部署后去 Inngest 后台 Sync，再发一次 social/reel.scheduled_go_public.due（只演练）看回执 standing 一栏列出会授权的 Reel；PM 点头打开 CTS 开关后，查 CTS 下一条排了日子的 Reel 当天 NZ 18 点后在 Facebook 上公开，库里授权记录 authorized_by 是 system:reel-auto-authorize、状态 consumed。不成先看回执 standing 里 reason。
done_on: 2026-12-12
done_ref: pr:4203
last_checked: 2026-12-22
check_note: 12-22 读库加公开页：12-13、12-15 至 12-21 系统授权的 Reel 状态 consumed 且 PUBLISHED；抽 3 条未登录能打开
verified_ref: doc:docs/ledger/evidence/2026-12-11-reel-standing-auto-public--2026-12-22.md
---
起因：Reel 每周要人在周卡上批，没人批就一直是草稿；PM 12-11 批准「按模板做、价格对官网、没敏感内容的由机器人放行，每周抽查」。A 级。
做法：客户设置 publishing_calendar_config.reel_auto_authorize = {enabled, basis} 打开后，每小时那一轮先替当天和明天的 Reel 过一遍原有的闸（审片清单、出镜授权、草稿内容一致、红线、团目录复核），过了就写一条跟周卡一样的「到点公开」授权，到点照旧再核一遍才公开。人批过的、人撤回的一律不动；总闸 REEL_AUTO_AUTHORIZE_OFF 一设，全部回到周卡，已写的系统授权到点也不认。 首评做不出追踪链接：照发，不发首评，回执标「要人看」并告警。
客人正脸（PM 12-11「可以带正脸，都应拿到客户的 consent」）：系统授权多一道闸，马良看到能认出的人、而这张工单没登记「主页可用」的出镜同意，或马良还没看过，一律不写系统授权，留给周卡上的人；到点公开前再核一次，同意被撤回就作废系统授权。按每张工单自己的马良结果和同意记录判，不按标题、不写死编号。12-11 用正式库 CTS 近 45 天 20 条 Reel 试算：G7 客人片 cd9f0849 被拦，重庆 48539b53 也被拦（马良看到人、没登记同意），02675237 放行。人在周卡上亲手批的不受这道闸管。12-13 起这道闸可以按客户关（CTS 关，别家照拦），见 2026-12-13-reel-face-check-client-switch。
现状（12-13）：改动单 #4203 已进主干；CTS 开关 12-12 晚已打开，依据是 PM 本人 12-12 21:29 回的「开」和 12-11「三类都放」。第 3b 刀（素材黑名单）不做：黑名单按素材库编号拦，而 Reel 工单只写文件路径、不记素材库编号，接上也拦不住任何东西；以后工单记了编号再接。这张卡没有要 PM 拍板的事。
搬到新版要带走什么（7 点）：docs/ledger/notes/2026-12-11-reel-standing-auto-public--carry-to-new-me.md

---
id: 2026-12-10-paused-draft-no-click-under-client-frame
title: 建暂停状态的广告草稿不再等 PM 点卡；客户框开着就自动建，开投/加钱仍要本人
status: decided
owner: pm
decided_on: 2026-12-10
source: session:36c5696e
verify_by: 2026-12-17
verify_how: 改动上线后，在老版 ME 查 CTS 下一张「建暂停草稿」卡：①action_runs 里这张 governance.p0_confirmation 卡的批准记录 decided_by_user = 「客户框常设授权」，没有等人点；②flywheel_actions 里对应 ads.paused_draft_hold 是 built、ads.create_ad 是 awaiting_approval；③Meta 里新系列、广告组、广告三层都是 PAUSED；④开投那张卡仍然停着等 PM 本人。任何一条不对：先把 CTS 的框改回 require_approval（自动建就停了），再找开发。
---
PM 12-10 原话：「回头检查一下投熟人广告、建草稿卡的工作，今后把需要我点的这个环节删除掉，不需要我点」。
做法：老版 ME 出「建暂停草稿」卡后，客户框写着「框里 AI 自己做」（CTS 现在就是）且是全新暂停系列，就按框自动确认并当场建暂停草稿；硬检查有红、框没开、要加进已有系列或广告组，仍等人点。
没放宽：开投卡、加预算卡、暂停卡、加图卡、地产房源卡一律不能走这条自动确认（只认「建暂停草稿」这一类卡）。建出来的系列/广告组/广告一律暂停，开投仍要 PM 本人点。
当晚状态：22:14 出的卡（1076133c）到 22:18 还没人点、Meta 里没建；改动要 Ray 亲手合并上线后才生效。
搬到新版 ME 要带走：「建暂停草稿不用人点」这条按客户配置（框的 mode）开关，不写死客户；只认暂停草稿这一类动作的白名单；开投仍单独要人。

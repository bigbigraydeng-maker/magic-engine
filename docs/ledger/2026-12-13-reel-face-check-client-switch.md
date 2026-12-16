---
id: 2026-12-13-reel-face-check-client-switch
title: Reel 自动发布的「有脸没同意记录就拦」改成按客户的开关，CTS 关掉，别的客户默认照拦（老版 ME）
status: verified
owner: agent
decided_on: 2026-12-13
done_on: 2026-12-13
done_ref: pr:4242
source: session:2567514d
client: CTS Tours NZ
verify_by: 2026-12-15
verify_how: 三样都对才算成。①读库里这个客户的 publishing_calendar_config.reel_auto_authorize.face_check，是 enforce=false 且依据不为空。②读 cron_run_logs 里 reel-scheduled-go-public 最近一轮的 summary.standing，这个客户的 face_check 是 enforced=false，依据和库里一样（这是程序自己读到的值）。③同一份回执里没有 face_hold:faces_need_consent 或 face_hold:faces_unchecked；有脸没同意记录的片被授权时，授权记录里带 face_waiver（看到几张脸、有没有同意记录、依据）。排期里暂时没有这种片就写「还没遇到」，不算不成。
check_note: 按卡上三项逐项读库核对全部对上
last_checked: 2026-12-15
verified_ref: doc:docs/ledger/evidence/2026-12-13-reel-face-check-client-switch--2026-12-15.md
---
依据（PM 本人，小助理窗口，169 和 164 核过原话）：12-13 10:27 NZ「人脸检查这项你可以关闭，我发给你的素材都是拿到人脸授权的」；问清图库路人也会放行后，10:28 回「整个关」。
做法：客户设置 reel_auto_authorize.face_check = {enforce:false, basis}；没写、写错、没依据、读不到都照拦。授权时读一次、公开前再读一次，重新打开后已授权没公开的会重新拦住。放行的在授权记录和运行记录里写看到几张脸（没查过写 not_checked）、有没有同意记录、依据。
还拦什么：看到了脸或没查过脸时，同意记录格式坏了、写着但不含脸书主页的照拦，画面检查记了「没通过」的也照拦；审片清单、logo、红线、团目录、草稿一致、外部上传片和广告用的同意检查都没动。
关掉的代价：图库里的路人也会放行，图库条款不保证画面里的人同意过；画面检查没跑成的片也算「没查过脸」，会放行；客人以后反悔怎么停：给工单加排除标记就行（brief.weekly_pack.excluded_by_card 写成一个对象：谁、什么时候、为什么；格式写错也照拦）。没授权的不会再授权；系统已经授权、还没公开的，到点不公开、授权作废、进待办提醒人撤回。人亲手批的不受标记管，要手动撤回。
上线读回（12-13）：代码单 PR 4235 在 18:39 合并；19:02 那轮还没写开关，程序读到 enforced=true（默认照拦）；19:52 写入开关；20:02 那轮读到 enforced=false，依据和库里一致，失败栏为空。授权记录里的 face_waiver 还没遇到：12-14 到 12-24 的 11 条里，有脸的 4 条都登记了同意，其余没脸。

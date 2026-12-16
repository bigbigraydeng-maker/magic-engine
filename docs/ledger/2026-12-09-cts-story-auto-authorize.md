---
id: 2026-12-09-cts-story-auto-authorize
title: Story 周包机器检查全过就由系统自动授权，不再等 PM 点；没过只推一次 Telegram 说卡在哪。按客户开关，只给 CTS 开，只管 Story
status: done
owner: agent
decided_on: 2026-12-09
done_on: 2026-12-09
done_ref: pr:4160
source: session:2567514d
verify_by: 2026-12-15
verify_how: 看四件事。①改动单合并并上线，且 CTS 的 publishing_calendar_config.story_auto_authorize 已写成 enabled=true、basis 是 PM 原话；任一没做 = 盖章「还没开」，不翻 failed。②下一个 CTS Story 周包（12/14–12/20 那周）生成后 20 分钟内，story_packs 那一行 authorized_by_email = system:story-auto-authorize；或者没授权，但 Telegram 收到一条「没有自动授权」并写明卡在哪，story-lite-publish 运行记录 summary.auto_authorize 里是 HELD。③授权后的条目到点 SENT 且有回执，Story 核查员的记录写「正常」。④别的客户没有一个周包被系统授权；Reel、图文、周卡的授权没变。四件都对才 verified。
last_checked: 2026-12-15
check_note: 查到：开关 enabled=true；12-10 至 12-12 共 4 个 story_packs 的 authorized_by_email 都是 system:story-auto-authorize。第③条（到点发出有回执）和 12/14-20 那周的包、第④条别家客户没核到，暂判不了
---
PM 2026-12-08 11:00（UTC）在统筹窗口原话：「这周的 story 必须要开，撤掉人工授权这一步，只需要加派 agent 去 check 结果」。起因：11-30 建好的 Story 包没人点授权，Facebook Story 12-05 后就停了。12-09 PM 回「开」，CTS 开关已开：PM 2026-12-09 01:19Z 在 169 号统筹窗口回「开」，01:24Z 由 164 号窗口在 clients 表 CTS 那一行的 publishing_calendar_config 里加了 story_auto_authorize（enabled=true，basis 写 PM 这次回「开」和此前原话）；原有五段设置前后一致。同时只把 9c3342f0、061d5814 两包标题里的「；197 号做，未授权」去掉，内容指纹没变。4147 合并于 2026-12-08 20:00:48Z（合并提交 064455e7e），新代码最晚 20:20:08Z 那次巡检已在线上跑（运行记录第一次带 auto_authorize）。
做法：每 20 分钟那次 Story 扫描先跑一步，查开了开关的客户的新周包，用跟人点授权前同一套预览检查（主页对、文字没价格、图没改过、客户在用）；唯一不同：已过点的条目记成「错过」不补发，其余照常授权，不再一条过点整包卡住；同一条 Story 已在别的已授权、更新或已停的包里就跳过这包，防止发两次、防止停掉的又被带回来。全过就以系统身份授权（有效期比最后一条多留 45 分钟）、依据写进运行记录、推一句「已自动授权」；不过就不授权，同样的卡点只推一次；出错也推一次并计进运行记录失败数。总闸 STORY_AUTO_AUTHORIZE_OFF 设成任何非 false 的值就全部回到人工授权。
事后核结果的是另一个角色：本机定时任务「CTS Story 核查员」（卡 2026-12-09-cts-story-result-checker-agent），出问题它点「停」，系统不会再自动授权已停掉的包。
搬到新版要带走什么：doc:docs/ledger/notes/2026-12-09-cts-story-auto-authorize--carry-to-new-me.md
按 §11：频率 高（每周、每天三个时点）/ IMPACT 高（卡在「动手」发布这一站）/ 收入 中 → P0。风险 A 级（发布授权、对外可见）。

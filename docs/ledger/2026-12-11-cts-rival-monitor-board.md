---
id: 2026-12-11-cts-rival-monitor-board
title: CTS 竞品监控页已上线（谁在 Facebook 和 Google 投中国团、同行卖什么团什么价），每周一自动刷新
status: done
owner: agent
decided_on: 2026-12-11
source: session:9d86a05f
verify_by: 2026-12-14
verify_how: 12-14 周一早上是第一次自动刷新。看三件事：本机定时任务 cts-rival-board-weekly 这次运行是成功；回复里有 PUBLISH_OK；ME 域名上的 CTS 竞品监控页（地址在个人 skill cts-rival-board-refresh 里）「数据截至」是 12-14。三样都对才算成。
done_on: 2026-12-11
done_ref: doc:docs/ledger/notes/2026-12-11-cts-rival-monitor-board--carry-to-new-me.md
---
PM 12-11 要一个单独页面监控 CTS 的竞争对手（Google / Facebook 投放的公司 + Wendy Wu 这类传统同行），看完第一版回「上线」。
12-11 已放上 ME 域名（和待办大屏共用的看板程序，加了一张只读数据小表和一个只读接口）；第一批：21 家公司、140 个团、Facebook 17 家、Google 18 家、8 个搜索词。
每周一 7:42 本机定时任务自动刷新（每次约 0.08 美元），12-11 当场试跑过一次。底稿在本机 ~/.claude/cts-rival-board/，刷新办法在个人 skill cts-rival-board-refresh。
搬新版要带走的东西见 notes 同名文件。

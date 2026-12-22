---
id: 2026-12-09-factory-narrated-real-footage-reel
title: 视频工厂能出「实拍 + 英文配音 + 卡点音乐」的 Reel（配音轨压音乐、字幕跟配音、logo 全程、ElevenLabs 配音工具、图库实拍入库）
status: done
owner: pm
decided_on: 2026-12-09
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-16
verify_how: 出片机用配音版 montage 真出一条 CTS 片并停在工厂审核页；查该工单 segments.json 里 props 有 voiceover 和 logoMode always，成片首帧和末帧都有 CTS logo、有音轨、时长 30–45 秒；没有这条工单就判不了
done_on: 2026-12-09
done_ref: pr:4156
last_checked: 2026-12-22
check_note: 12-22：PR 4156 已合并；配音版工单夜巡读不到，判不了；连续判不了，交 PM
---
198 号窗口。代码只改工厂引擎和两个本机工具，没碰出片机主文件。
CTS 规矩在 Dropbox 品牌包 factory_profile.json 的 narration 段（客户配置，不进仓库）。
搬到新版要带走什么：见 docs/ledger/notes/2026-12-09-factory-narrated-real-footage-reel--carry-to-new-me.md。

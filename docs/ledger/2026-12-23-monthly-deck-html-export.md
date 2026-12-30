---
id: 2026-12-23-monthly-deck-html-export
title: 客户月报页新增互动 HTML Deck 单文件导出（PR 1/2）
status: done
owner: pm
decided_on: 2026-12-23
source: issue:4363
verify_how: 月报页点「互动 Deck 导出」下载 HTML，翻页与打印预览正常；exportDeckHtml 单测全绿。
done_on: 2026-12-23
done_ref: pr:4365
last_checked: 2026-12-30
check_note: 判不了：main 上导出单测 5 条全过；月报页点「互动 Deck 导出」下载后翻页和打印预览要登录后台看，没核
---

月报「Download HTML」旁增加「互动 Deck 导出」：9 页 2026 VI 杂志叙事、零外链、
支持 overrides 供后续 FDE 微调；不暴露 usage 与 geo.directive_id。原 HTML 导出未改。
闭环 PR 2/2（定时草稿、私密分享）另单 #4364。
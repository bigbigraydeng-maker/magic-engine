---
id: 2026-12-08-tailor-made-duplicate-quote-ref-plain-error
title: CTS 行程单报价编号撞号时，顾问看到中文提示、点名撞了哪张单和怎么改，不再是英文数据库报错
status: decided
owner: agent
decided_on: 2026-12-08
source: session:ec706eb1
verify_by: 2026-12-15
verify_how: 上线后在 CTS 行程单里把编号改成一张已有单的编号，页面应显示「没保存上：报价编号「X」已经被另一张行程单「…」用了」；看到这句算成
---
起因：12-08 顾问给 Bigio 夫妇新开改版单，填了旧单同一个编号，自动保存全部报英文 duplicate key，改动都没存上。
PM 回「改」。同时另开一张数据库改动单允许同号共用（留 Ray 亲手合），见卡 2026-12-08-tailor-made-allow-shared-quote-ref。
搬新版：只带走 store.ts 里 duplicateQuoteRefMessage 这段提示逻辑，无客户专属内容。

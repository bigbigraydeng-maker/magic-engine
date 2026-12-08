---
id: 2026-12-08-tailor-made-allow-shared-quote-ref
title: CTS 行程单允许同一个报价编号用在多张单上（同一位客人的改版单），去掉数据库里的唯一规则
status: decided
owner: pm
decided_on: 2026-12-08
source: session:ec706eb1
verify_by: 2026-12-15
verify_how: Ray 合并并应用后，在 CTS 新建一张单填一个已有编号，自动保存成功、列表里两张单都在；保存成功算成
---
起因：顾问用自家订单号当报价编号，同一位客人改一版就新开一张单，原规则让第二张永远存不上（12-08 Bigio 实测）。
PM 回「改」。改了数据库规则，按规矩留给 Ray 亲手合、亲手应用；不改任何已有行。
搬新版：新版的行程单表从一开始就别给报价编号加唯一规则。

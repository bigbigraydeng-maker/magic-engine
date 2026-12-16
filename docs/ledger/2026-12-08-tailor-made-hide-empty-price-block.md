---
id: 2026-12-08-tailor-made-hide-empty-price-block
title: CTS 行程单不报价时（金额、说明、计价方式都空）PDF 上不再出现「Your price」框
status: decided
owner: agent
decided_on: 2026-12-08
source: session:ec706eb1
verify_by: 2026-12-15
verify_how: 上线后在老版 ME 打开 CTS4270104 Bigio 那张单导出 PDF，全文没有「Your price」和任何价格数字算成
---
起因：Bigio 母子行程单 Rev 4 不带价格，但系统里留着 Rev 3 导入的价格，客户反馈；价格已清空，但模板仍画空价格框。
搬新版：新版行程单模板同样要支持「不报价就不画价格框」。

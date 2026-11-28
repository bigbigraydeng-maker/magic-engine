# 2026-11-26-client-contracts-skill-master-v1 · 详细记录

原是台账卡正文，2026-11-28 因超出卡片格式（正文≤5行、不写账户号）搬到这里，公司税号一处已隐去并标了〔〕，其余未改；未隐去的原文在本机 docs/clients/_ledger-private-notes/2026-11-26-client-contracts-skill-master-v1.md。卡片：docs/ledger/2026-11-26-client-contracts-skill-master-v1.md

做了什么：skill 在 ~/.claude/skills/client-contracts/；工具、母版、编号表在 Dropbox「Magic Engine/合同/」。用母版 v1.0 重出 TradePlus 合同，PDF 文字与 11-26 发给客户的版本逐字一致（10 页）。另测了 7 种出错情况（报价对不上、澳洲加 GST、新西兰无 GST 号、留 [●]、全称和登记表不一致、漏填、缺私密账号文件），全部被拦住。

还没定、等 PM：
1. （已定）PM 11-26 回「印」：澳元收款合同直接印 Wise 澳元账号，账号只存 Dropbox「合同/_private/payment-accounts.toml」。
2. （已定）PM 11-26 给了公司 GST 号〔号码见本机原文〕 和纽币收款账号；母版 v1.1 能出新西兰客户合同（加 15% GST、印纽币账号），已用假客户试跑通过。
3. 电签那一步（谷歌云端硬盘「请求电子签名」）是照功能写的，没真点过；第一次真用时核对并更新 references/esign-google-drive.md。


11-26 晚 PM 回「改」：发票工具改成按合同选开票方。公司客户（client.billingEntity=company）用 MAGIC ENGINE AI TECHNOLOGY LIMITED，公司信息和收款账号跟合同共用 Dropbox「合同/」那两份文件；澳洲客户发票标题 INVOICE、AUD、不收 GST（工具会拦）。CTS/NAL 仍用 Ray 个人，发票文字对照验证一字未变。新建 data/clients/tradeplus.json。TradePlus 第一个月服务费发票（按合同 11-26 开、7 天内付）还没开。

---
id: 2026-12-01-tailor-made-drop-net-rate-default
title: 新建定制行程单默认不再带「净价、不含佣金」
status: done
owner: agent
decided_on: 2026-12-01
source: session:60e54fba
verify_by: 2026-12-02
verify_how: 上线后看 createBlankItinerary 在生产版本里不含该句；之后新建的行程单默认注意事项里没有 net rates 字样即算成（不必专门新建测试单）
done_on: 2026-12-01
done_ref: commit:ecfa123b8
---
PM 回「去掉」。这份报价直接发终端客户。取代 11-25 加入该默认句的做法；同行报价需要时顾问手动加。
旧行程单不改（部分仍带该句），汇率调价那句保留。

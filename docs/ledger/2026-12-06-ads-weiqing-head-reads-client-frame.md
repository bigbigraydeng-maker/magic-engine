---
id: 2026-12-06-ads-weiqing-head-reads-client-frame
title: 卫青主脑早报按客户的「框」判——目标从库里的客户配置读，每个合格客人花费只算收表单的广告，加一行「本月三样花了多少、离上限还剩多少」；共享代码和公开仓库里不写任何客户的数
status: decided
owner: agent
decided_on: 2026-12-06
source: session:cf5c4a6c
verify_by: 2026-12-08
verify_how: 先查两件事有没有发生——主脑改动单合并上线没有、CTS 的框那一行写进库没有（台账卡 2026-12-06-cts-ads-frame-decided）；任一没发生只盖章写原因，不判不成。都发生了，看之后第一个新西兰 07:40 的 cron_run_logs（job_name = ads-weiqing-head，summary.trigger 是 cron、dry_run 是 false）里 CTS 那份早报原文——①「每个合格客人花了」那行写「目标：NZ$」加框里的数，后面带「贵了 …」或「没超」，不再有「目标：还没定」和「历史参考」；②同一行写「只算收表单的广告」；③有一行「· 本月花钱（脸书和 Instagram、谷歌搜索、YouTube 合计每月最多 NZ$…）」，并写明谷歌搜索、YouTube 的花费 ME 还读不到。三条都在才算成；写「没测成」要看括号里的原因
---
设计 docs/specs/2026-12-05-ads-weiqing-head-v1.md（第 2、2.1 节）；框的读法 src/lib/ads-strategy/frame/client-frame.ts；主脑 src/lib/ads-strategy/agents/weiqing-head/。
框存在 client_automation_policies 一行（action_key = client_frame.ads，数在 metadata），不建表不改表；内核和自治开关同步都按动作类型精确读，不会碰这一行。
这一刀只按框判、不动手；不许碰清单和试验金只记在框里，执行拦截留给「动手」那一刀。
老版 ME 读不到谷歌搜索和 YouTube 的花费，本月那一行只算脸书和 Instagram，消息里照实写；不为这个新接谷歌接口。

---
id: 2026-12-16-reel-readback-video-likes
title: 工厂片读数第二刀：视频那层只问文档里有的赞和留言（不再问 reactions），字段不认时当场记原因和原文
status: decided
owner: agent
decided_on: 2026-12-16
source: session:2567514d
verify_by: 2026-12-18
verify_how: ①读老版 ME 库 social_post_measurement_receipts，外滩片（工单 02675237，12-17 公开）的 4 小时回执（约 12-17 22:05 写）是 partial，values 里有 likes 和 comments 两个数，shares 记没核实。②要是还读不到，就算没修好，回执的 reason 和 missing.__error 里要有 Facebook 原文、没有钥匙。③同一天图文的回执照旧 ok 或 partial，没有一条因为这次改动变成读不到。
---
12-16 22:05 熊猫片的报错原文是「视频那层没有 reactions」。第一刀（4294）只去掉了转发数，当时测试里的假 Graph 也只照猜的原因拦转发数，所以测试绿、线上照败。
这次把视频那层要的每一项对过 Meta 官方 Video 文档，只留赞（likes）和留言（comments）；假 Graph 改成照文档字段表拦，样本用线上真回的那句。
视频那层碰到「字段不认」直接写永久回执，原因 graph_field_unsupported、带原文，不再空转三次只剩「重试用完」。图文的请求和报错分类一行没改。
没做到的：本机不碰主页钥匙，没法当场真读；12-11、12-13 两条片和熊猫片 4 小时那次的数补不回来，补读要 Inngest 钥匙。熊猫片 72 小时读数（12-19 18:05）也会用新代码读。
谁定的：169 号窗口按 B 级派的活，代码按 PM 12-10 常设授权。

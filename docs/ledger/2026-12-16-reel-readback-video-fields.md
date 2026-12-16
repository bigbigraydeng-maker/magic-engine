---
id: 2026-12-16-reel-readback-video-fields
title: 工厂片发布后的 4 小时 / 72 小时读数恢复（不再向视频要转发数），读不到时留下报错原文
status: decided
owner: agent
decided_on: 2026-12-16
source: session:2567514d
verify_by: 2026-12-17
verify_how: ①读老版 ME 库 social_post_measurement_receipts，idempotency_key 以 factory-reel 开头、12-16 18:00 以后写的回执是 ok 或 partial，不再是 retries_exhausted。②要是还读不到，那条回执的 missing.__error 里有 Facebook 报错原文，而且没有钥匙。③12-17 07:25 社媒自测第 5 站不再写「一条都没读到 72 小时的数」。
---
12-11 起工厂片 5 次读数全失败，同一主页的图文 25 次全成功，所以不是授权问题。11-11 那次改动让片子改问视频那层，却照旧要转发数，视频那层没有这一项。
这次只给片子去掉转发数（记「没核实」，不记 0），图文的请求一个字没改。报错原文抹掉钥匙后写进回执的 missing.__error 和重试日志，reason 仍是原来的固定词。
没做到的：本机不碰主页钥匙，没法当场真读；真读交给 12-16 18:02 那条片的 72 小时读数和熊猫片的 4 小时读数。12-11 那条片的 72 小时数补不回来，补读要重发读数请求，得用 Inngest 钥匙。
谁定的：169 号窗口按 B 级派的活，代码按 PM 12-10 常设授权。

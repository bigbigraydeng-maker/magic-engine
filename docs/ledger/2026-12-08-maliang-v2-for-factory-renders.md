---
id: 2026-12-08-maliang-v2-for-factory-renders
title: 工厂出的片子也走马良新版审片（逐镜头描述 + 听写配音），YouTube 私享上传前的检查才找得到证据；先给 CTS 三月团 8 条补审
status: decided
owner: agent
decided_on: 2026-12-08
source: session:c597a2b2
verify_by: 2026-12-11
verify_how: 两件都成才算成。①本卡改动上线后新渲染的工厂单，output.maliang_check.check_version 是 v2 且有 shots：查 content_work_orders 里 created_at 晚于上线时间、带 maliang_check 的单，全部是 v2；有一条 v1 就是没生效。②CTS 三月团 4 条社媒短片（09b5101a、b94ebbe8、26239a59、255e5fd7）PM 在审片页点通过后，youtube_publish_receipts 里对应工单有私享上传那一步的回执，失败原因里不再出现「没有逐镜头的机器审片记录」（no shot-by-shot machine review）。PM 到期还没点通过 → 只盖章写「PM 还没点」，不翻 failed。
---
PM 12-08 回「跑」：改代码，并给 8 条三月片补审，合计约 0.4 美元，以后每条工厂片约 5 美分。
原因：服务器上马良只给「外部上传的成片」跑新版，工厂模板片一律旧版（只有九宫格，没有逐镜头和配音听写）；YouTube 标题和价格两道检查读的是新版字段，旧版全判「不知道」，上传就卡住。每周出稿的补审只补完全没审过的片，已有旧版记录的片永远轮不到。12-07 我说「本机出片程序太旧」是判断错了：新旧出片程序都只是把成片交给服务器，审哪一版由服务器决定，本机程序不用为这件事更新。
新版保留旧版的九宫格结论，只多查逐镜头、音轨（全片无声判不过）和可辨认人脸；工厂片目前不走出镜授权闸（见 2026-11-04-consent-gate-known-gaps），所以不会因为片里有游客就被拦。
近 45 天还有 26 条工厂片只有旧版记录，等这 8 条补审跑通再定要不要补。
按 §11：频率 中 / IMPACT 高（社媒第 4 站发布被卡）/ 收入 低 → P2。风险 B 级。

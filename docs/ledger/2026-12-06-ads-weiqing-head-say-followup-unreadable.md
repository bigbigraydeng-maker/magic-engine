---
id: 2026-12-06-ads-weiqing-head-say-followup-unreadable
title: 卫青主脑读不到线索跟进时，早报和运行记录里都要写一句「线索跟进这次读不到」
status: decided
owner: agent
decided_on: 2026-12-06
source: session:cf5c4a6c
verify_how: 查主干——主脑读线索跟进失败时（facts 里 followup 是读不到），早报正文里出现一句说明线索跟进这次读不到，运行记录（cron_run_logs 里 job = ads-weiqing-head 的 summary）里也有对应字段；有测试钉住这两处。都在才算做完
---
起因：12-06 魏征第二轮复核卫青主脑（#4092）时顺带提的小尾巴。现在线索跟进读不到时，广告健康页会单列「读不到」，但早报和运行记录里一句都不提，PM 只看早报会以为跟进那边没事。
跟 2026-12-06-ads-weiqing-head-goal-pace-one-source 那张卡是同一批后续，可以一起做。

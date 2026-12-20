---
id: 2026-12-21-asset-retry-skip-open-upload-card
title: 自动重审遇到「已过三关、等人确认上传」的片，不再每轮重复出上传确认卡
status: decided
owner: agent
decided_on: 2026-12-21
source: session:ca3e0d15
verify_by: 2026-12-23
verify_how: 看 factory-asset-dual-review-retry 运行记录，awaitingCard 大于 0 且之后不再新增 ads.video_upload_hold 记录；旧的重复卡要不要清，等 PM 回话
---
12-17 起每轮重审给已过三关的片又出了一张上传确认卡，7 张单共约 28 张，全是「等确认」状态。根因：这类单没有三关记录，被误当成「从没跑过」。
修法：单子已有未处理的上传确认卡就跳过，运行记录单列 awaitingCard。旧的重复卡不自动清，清理要 PM 点头。

---
id: 2026-12-21-video-upload-card-removed
title: 取消成片上传确认卡：三关过了的成片直接传到客户登记的广告账户
status: decided
owner: agent
decided_on: 2026-12-21
source: session:ca3e0d15
verify_by: 2026-12-23
verify_how: 合并部署后看 flywheel_actions 里 ads.video_upload_hold 有 executed 记录、对应工单进了素材池；确认卡页面不再出现上传卡；没有新建或打开任何广告
---
PM 12-21 原话：「这个确认卡我之前说过，需要删除掉。这个流程非常冗余，没有必要」。
做法：只传文件，不建广告、不开投、不改预算；同一文件不传两次；ME_CREATIVE_POOL_META_UPLOAD=0 仍可整个关掉。
旧卡 30 分钟就过期，从没成功传过一条。取代 2026-11-09-video-upload-card，也让 2026-12-21-asset-retry-skip-open-upload-card 的验法作废。

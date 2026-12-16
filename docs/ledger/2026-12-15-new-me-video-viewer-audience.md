---
id: 2026-12-15-new-me-video-viewer-audience
title: 新版 ME 补能力：广告能投给看过本主页视频一半以上的人
status: decided
owner: agent
decided_on: 2026-12-15
source: session:2d91b6d2
verify_by: 2026-12-20
verify_how: 新版仓库改动单已合并且 PM 点头部署后，对目标客户读一次受众清单能返回人数和状态；没上线就如实记没上线
---
PM 回「按这个走」：先补功能，再对看过视频的人投表单广告（目标 2026-12-21 前可用）。
做在新版 ME 平台仓库 magic-engine-dev/magic-engine-platform，分支 ray/ads-video-audience。
部署、真实广告账户上的首次写操作、接受 Meta 受众条款（如需要），都要 PM 本人点头。

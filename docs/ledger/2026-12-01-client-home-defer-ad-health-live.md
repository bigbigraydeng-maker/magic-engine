---
id: 2026-12-01-client-home-defer-ad-health-live
title: 客户工作台首页不等 ad-health/live 再出状态卡
status: done
owner: agent
decided_on: 2026-12-01
source: pr:4047
verify_how: 登录后打开任一客户 /dashboard/clients/<id>：「现在怎么样」应在数秒内结束「读取中」并出现任务/计划等卡片，不必等广告实时花费；广告卡副标题随后可更新为今日花费；后台标签页切走后广告健康「节奏」面板不应每 2 分钟继续打 live（对照 Render 请求日志可选）
done_on: 2026-12-01
done_ref: pr:4047
---
Ray 夜巡：live 中位约 4.5s 拖住首页整页 loading。首页先拉非 live 信号；live 花费晚到再补广告卡副标题。LIVE 缓存 120s 对齐 2 分钟轮询；节奏面板在标签隐藏时不轮询、回到前台再刷。
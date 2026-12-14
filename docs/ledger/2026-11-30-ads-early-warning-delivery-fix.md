---
id: 2026-11-30-ads-early-warning-delivery-fix
title: 修好 ME 自带的广告当天预警——ME 自己人也能收到 Telegram、不再刷屏、不再改写客户设置、设置页能开关
status: decided
owner: agent
decided_on: 2026-11-30
source: session:ca3e0d15
verify_by: 2026-12-11
verify_how: 主干部署、Render 配好 TELEGRAM_BOT_TOKEN_ME 和 ADS_ALERT_OPS_CHAT_IDS、CTS 打开开关之后——cron_run_logs 里 ad-intraday-spend-sample 最近一行 summary.earlyWarning.clients ≥ 1 且 clientErrors = 0；用生产库花费采样和日数据复算，命中那天 earlyWarning.state 里该客户当天 receipts 非空且 PM 的 Telegram 收到同一条；同一天同一类不超过 3 条
---
PM 11-30 回「修」。依据台账 2026-11-30-cts-ads-intraday-alert 查实的三个原因。
改法：报警记录从客户设置挪到定时任务自己的运行日志（不再读出整份设置再写回）；收件人加 ME 自己人的 Telegram 对话（环境变量）；零结果也去重，贵 25% 以上才再推、一天最多 3 次，夜里 22 点到早 8 点不推；新增「昨天就贵」「钱花不出去」两条；门槛按客户在设置页填。
生效还差三步：合并部署、PM 在 Render 粘机器人密钥和对话编号、CTS 设置页打开（花到 60 才判、140%、跟前 3 天比）。跑稳两天后，本机任务 cts-ads-intraday-alert 缩成每天一次的看门狗（只看断线和该投没投）。

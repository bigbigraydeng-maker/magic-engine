---
id: 2026-11-30-ads-telegram-webhook-fail-closed
title: 广告预警机器人的收信接口没配口令时改成一律拒绝——配机器人密钥之前必须先上线
status: decided
owner: agent
decided_on: 2026-11-30
source: session:ca3e0d15
verify_by: 2026-12-03
verify_how: 上线后对 https://app.magicengine.com.au/api/webhooks/telegram/me-ads-alerts 发一个不带口令的 POST（正文 {}），返回 401 算成；返回 200 算不成
---
原来没配 TELEGRAM_WEBHOOK_SECRET_ME 就不校验：一旦配上机器人密钥，外人可以冒充 Telegram 发消息、猜 6 位绑定码，绑上后收到客户的广告预警。现在机器人密钥没配，没有实际暴露。发预警只用发送功能，不受影响。

---
id: 2026-12-11-cts-frame-agent-key-renew
title: CTS 框内开投专用钥匙 2027-03-09 过期，到期前换新，否则「撤」和 AI 起草都会失效
status: decided
owner: agent
decided_on: 2026-12-11
source: session:10f05139
verify_by: 2027-03-02
verify_how: 查老版 ME client_api_keys 里 CTS 那把 scopes=ads:frame-launch、编号 f5002c94 的钥匙。过期时间晚于 2027-03-16（已换新）就算成。没换：用全局管理员身份调 /api/frame-agent/clients/c0000000-0000-0000-0000-000000000000/keys 发一把 89 天的新钥匙，写进本机 ~/.claude/channels/telegram/frame-agent.key（权限 600），再看 ~/.claude/channels/telegram/frame-revoke-watch.log 最后一行没有报错。
---
2026-12-11 PM 回「合 4181」后发的钥匙（编号 f5002c94，前缀 me_live_s3v2，上限 90 天，过期 2027-03-09 13:11 UTC）。它同时给两样东西用：本机每 2 分钟一次的「撤」监听（launchd `com.magicengine.frame-revoke-watch`），和 AI 走新入口起草暂停广告。过期后两样都安静地失败：PM 回「撤」不会停广告。

---
id: 2026-12-06-ads-weiqing-head-skip-recently-changed-units
title: 卫青主脑排建议前先看近 72 小时这个组动没动过，动过的跳过或标「X 日已减过，先看效果」
status: decided
owner: agent
decided_on: 2026-12-06
source: session:cf5c4a6c
verify_how: 查主干——主脑（src/lib/ads-strategy/agents/weiqing-head/）排候选前读近 72 小时每个组有没有真实设置变化（广告快照表 ad_entity_snapshots 里 capture_reason = changed 的记录，加上内核执行记录），动过的组要么不进今天的 1~3 条，要么在建议里写明「X 日已减过 / 已暂停，先看效果」；有测试钉住「前一天刚被减过的组不会被原样再建议一次」；读法跟内核 72 小时冷却用的是同一份共享代码，不是主脑另写一份。都在才算做完
---
起因：12-06 165 号窗口（CTS 脸书框内巡检）分工时提的。165 从 12-06 起每天新西兰 10:00 在框内减预算 20% 或暂停单组，同一个组 72 小时内不重复动。卫青主脑 07:40 只读巡察那一行，不看近 72 小时动过什么，所以可能建议一个前一天刚被减过的组。
数据以 ME 服务器上能读到的为准：人工在广告后台改的，看广告快照表里标成「设置变了」的记录；ME 自己动的，看内核执行记录。165 本机的改动日志（Dropbox）和本机状态文件服务器读不到，只在本机核对时用。
现成的读法在 src/lib/capabilities/ads/envelope-facts.ts（hoursSinceOwnLastAction 和快照冷却那段），但主脑有守卫测试（weiqing-head/__tests__/guard.test.ts）不许引用 capabilities/。做这条时先把这段只读的读法挪到共享位置，内核和主脑都从那里引，别另写一份，也别为了引用它放松守卫。
跟 2026-12-06-ads-weiqing-head-goal-pace-one-source 那张卡是同一批后续，可以一起做。

---
id: 2026-11-30-ads-refresh-snapshot-after-write
title: ME 自己改完预算或暂停广告后马上重读一次脸书设置，下一张卡不再按旧预算算
status: decided
owner: agent
decided_on: 2026-11-30
source: session:ca3e0d15
verify_by: 2026-12-05
verify_how: 合并部署后 ME 下一次降预算成功时，查 ad_entity_snapshots：该广告组在动作完成后 1 分钟内有一行 capture_reason 为 changed、日预算等于新数，且同一时刻其他没变的实体没有新行；算成。没有改预算的机会就往后挪，不为验证去改钱
---
PM 11-30：「你先给我修复这个功能，我们的广告功能不够智能」。23:40 把 200 降到 160 成功，之后出的暂停草稿卡仍按 200 算、点不了，要等 01:30 的定期抓取。
查实：动作前会抓快照，动作后从来没人抓（kernel_post 生产库 0 行）。改成写成功或撤回后用普通抓取，只写真变了的实体；不用 kernel_post（见 2026-10-19-kernel-post-snapshot-is-client-wide）。
抓取失败只记日志，不让动作失败：动作失败会触发自动撤回，钱会被改回去。页面点完没反应是另一件（152 号窗口在修）。

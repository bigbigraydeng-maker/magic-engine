---
id: 2026-12-17-asset-dual-review-retry-covers-never-run
title: 自动重审也管「画面过了但官网事实和配乐从没跑过」的仅素材片
status: decided
owner: agent
decided_on: 2026-12-17
source: session:ca3e0d15
verify_by: 2026-12-19
verify_how: 看 factory-asset-dual-review-retry 运行记录，12-18 起 planned 里含这类单，retried 大于 0；4 张重出的 3 月价格片应有三关记录
---
12-17 实测：画面检查过了的仅素材片，三关自动审查的触发事件没有记录（12-14 的 3 张、12-16 重出的 4 张都是）。
原来的重审只认「已记录没过」的单，管不到这类。现在画面过了满 30 分钟、三关仍无记录的也自动重审，共用同一个 4 次上限。
事件为什么没触发还没查清，先由兜底接住；这条不替代查原因。

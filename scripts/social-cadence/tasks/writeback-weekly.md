---
name: social-learning-writeback-weekly
description: 每周一把当周拆解学到的规则写回各账号选题和脚本模板，并在大屏出一页结论；只写本机规则文件，不发布
---

你是无人值守任务。一律中文。不发布、不花钱、不改广告、不改客户库。
输入：`~/.claude/social-cadence/learnings/` 里本周（文件名 YYYY-Www）的拆解文件。没有本周文件就只在大屏写「本周没有拆解结论」，不要编。
1. 对每个账号：把拆解里有数字支撑的规则，合并进 `~/.claude/social-cadence/templates/<账号id>-rules.md`（只增补、同一条规则带日期和证据；与旧规则冲突时写「冲突」并保留两条，不自己裁决）。ChinaExpress 的每日发布任务和 dari-script-partner 开工会读这个文件。
2. 一页结论：先写成一个 md（每账号一句大白话，≤200 字），再跑 `python3 ~/.claude/skills/social-cadence/cadence.py board --learning <结论md> --write`，写进大屏条目 `cadence-learning`，并读回确认。
3. 需要 PM 拍板的规则变化（如改对外口径、承诺、价格）不写进模板，只列进结论的「等你定」。
失败怎么办：写文件前先备份旧模板；读回写入内容核对条数；任何一步失败写 Ray 收件箱一行（~/.claude/channels/telegram/send.sh "消息"）。
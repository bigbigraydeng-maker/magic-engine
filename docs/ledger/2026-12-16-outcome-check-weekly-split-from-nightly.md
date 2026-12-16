---
id: 2026-12-16-outcome-check-weekly-split-from-nightly
title: 广告/社媒/SEO 效果卡单独每周一、四核对，不再跟开发卡挤每晚夜巡（PM 回「先做效果核对」）
status: decided
owner: agent
decided_on: 2026-12-16
source: session:2b708a29
verify_by: 2026-12-18
verify_how: "查 12-17 11:00 那次定时运行：GitHub 有分支以 claude/outcome-check- 开头的改动单，或本机 ~/.claude/outcome-check/2026-12-17.md 末行 receipt 写了 checked 数。有一样且 checked≥1 算成；两样都没有算不成，先看任务运行记录卡在哪一步"
---
起因：12-16 抽查，台账约 8% 的卡核过；30 张过期卡里只有 8 张是营销效果，夜巡一晚 20 张、只看 14 天内，效果卡轮不到。
做法：本机技能 outcome-check-weekly（筛卡脚本+只读读数+判+写回打法手册），定时任务每周一、四 11:00；夜巡挑卡脚本自动跳过这类卡。
只读后台，不改广告、不发布、不花钱。

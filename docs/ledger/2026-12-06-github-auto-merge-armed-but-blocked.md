---
id: 2026-12-06-github-auto-merge-armed-but-blocked
title: 合并闸写了「自动合并」、两项必过检查都绿，GitHub 却一直挡着不合——4098 最后由 PM 手动合，4069 至今卡着，根因没查出来
status: decided
owner: agent
decided_on: 2026-12-06
source: pr:4098
verify_how: 查出 GitHub 为什么在两项必过检查都绿时仍判「挡着」并修好之后算成：下一张合并闸判「自动合并」的单在 10 分钟内由 github-actions 合进去（不需要 PM 手动），并且当时开着自动合并却挡着的单（如 4069）逐张合掉或写明原因。没找到根因之前不翻状态
---
按 §11：频率 高 / IMPACT 中 / 收入 低 → P2。不改代码，只记现状和已排除的方向。
时间线、已排除的几项、观察到的规律写在 docs/ledger/notes/2026-12-06-github-auto-merge-armed-but-blocked.md。
规律一句话：合并闸那一刻 GitHub 判可以合，就直接合（时间线只有 github-actions 合并）；那一刻 GitHub 判挡着，就只开自动合并，之后 GitHub 再也没自己合过。
2026-12-11 根因查到：挡着的是草稿时被跳过的那条 `Run PR checks`（SKIPPED），GitHub 把它和转正式后那条 SUCCESS 都算必过。绕过：转正式后刷一次主干（`gh pr update-branch`），别重跑草稿那次运行。证据和做法在 notes；工作流里草稿跳过那条没改，状态不翻。

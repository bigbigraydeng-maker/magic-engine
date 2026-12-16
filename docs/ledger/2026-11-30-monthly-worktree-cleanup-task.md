---
id: 2026-11-30-monthly-worktree-cleanup-task
title: 每月 1 号自动清理本机旧代码副本
status: done
owner: agent
decided_on: 2026-11-30
source: session:6b17cbaa
verify_by: 2026-12-01
verify_how: 看 ~/.claude/logs/worktree-cleanup/ 里 12-01 有没有新记录、最后一行 SUMMARY 里 failed=0，且 PM 收到 Telegram 报告；三条都有算成
done_on: 2026-11-30
done_ref: doc:docs/ledger/evidence/2026-11-30-mac-local-worktree-cleanup--removed-list.md
---
PM 说「做成每个月的固定工作」。本机定时任务 monthly-worktree-cleanup，每月 1 号 10 点跑脚本 ~/.claude/scripts/monthly-worktree-cleanup.sh。
只删：没有没存的文件、没被锁住、改动已存到 GitHub、14 天没动（Claude 应用自己的副本要 30 天）的副本；不强删，不删分支，不碰普通文件夹。
11-30 已当场跑过一次（见同目录 evidence 名单文件的补充段）。

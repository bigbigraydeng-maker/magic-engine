---
id: 2026-12-28-tradeplus-site-backup-kept-fresh
title: TradePlus 网站源码每次改完都更新备份，两周后核有没有跟上
status: done
owner: agent
decided_on: 2026-12-28
source: session:3e6786d1
verify_by: 2027-01-11
verify_how: 在本机比对 docs/clients/tradeplus-flooring/new-site 和 ~/Projects/tradeplus-site/new-site（忽略 __pycache__、.wrangler、.DS_Store），没有差异，且本机提交号等于 GitHub 主分支提交号，算成。
done_on: 2026-12-28
done_ref: doc:docs/ledger/notes/2026-12-28-fde-pipeline-window-closeout.md
---
Ray 12-28 回「要」。307 窗口负责每次改完跑 ~/Projects/tradeplus-site/backup.sh，它不会发布网站。

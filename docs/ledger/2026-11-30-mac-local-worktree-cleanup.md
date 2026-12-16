---
id: 2026-11-30-mac-local-worktree-cleanup
title: 清掉本机 55 个没用的旧代码副本，腾出约 21GB
status: verified
owner: agent
decided_on: 2026-11-30
source: session:6b17cbaa
verify_how: 已完成的一次性工作，看 done_ref 指向的成品在不在即可
done_on: 2026-11-30
done_ref: doc:docs/ledger/evidence/2026-11-30-mac-local-worktree-cleanup--removed-list.md
last_checked: 2026-12-12
check_note: 清理清单成品仍在主干
verified_ref: doc:docs/ledger/evidence/2026-11-30-mac-local-worktree-cleanup--2026-12-12.md
---
PM 回「删」。只删干净、改动已存到 GitHub、两天以上没动的副本，分支全保留，GitHub 不受影响。
没删：只在本机有改动的 6 个、里面有没存文件的 3 个（含 magic-engine-worker 的密钥备份）、
Claude 应用自己管的 .claude/worktrees、5 个非代码文件夹（如 cts-remotion 2.1GB）。

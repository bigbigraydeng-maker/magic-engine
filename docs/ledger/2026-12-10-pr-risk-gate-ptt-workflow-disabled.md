---
id: 2026-12-10-pr-risk-gate-ptt-workflow-disabled
title: 「PR risk gate」检查 12-02 起被 GitHub 挡住启动不了，已关掉；判级改由备用检查「PR risk gate refresh」独自负责
status: verified
owner: agent
decided_on: 2026-12-10
source: session:e00dc2ec
verify_by: 2026-12-12
verify_how: 看 12-10 之后新开的改动单：不再出现「PR risk gate」启动失败的红叉，且每张都有「Risk gate」结果（来自 refresh）；有单子缺「Risk gate」就重开这道检查查原因
done_on: 2026-12-10
done_ref: doc:docs/ledger/notes/2026-12-10-pr-risk-gate-ptt-workflow-disabled.md
last_checked: 2026-12-12
check_note: 旧检查已停，12-11 起 8 张新单都有 Risk gate 结果
verified_ref: doc:docs/ledger/evidence/2026-12-10-pr-risk-gate-ptt-workflow-disabled--2026-12-12.md
---
PM 12-10 回「关」。原因：GitHub 12-02 起默认禁止公开仓库用 pull_request_target 触发，该检查此后每次 startup_failure。
备用检查在常规检查跑完后用同一判级脚本写「Risk gate」，A 级单没有绕过闸门。细节见 done_ref 笔记。

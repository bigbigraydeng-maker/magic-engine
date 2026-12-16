# 证据 · 2026-12-10-pr-risk-gate-ptt-workflow-disabled · 2026-12-12
fetched_at: 2026-12-12T21:50+13:00
查了什么：旧检查是否已停、之后的改动单是否还有启动失败、是否都有 Risk gate 结果
数字：gh workflow list --all → 「PR risk gate」状态 disabled_manually，「PR risk gate refresh」active；旧检查最近 5 次运行全是 12-10 10:25 及之前的 startup_failure，之后无新运行；PR 4214–4225 共 8 张（12-11 至 12-12 新开）逐张 gh pr checks，全部有「Risk gate」且 pass
来源/命令：gh workflow list / gh run list / gh pr checks
结论：成。旧检查已停，新单都有 Risk gate

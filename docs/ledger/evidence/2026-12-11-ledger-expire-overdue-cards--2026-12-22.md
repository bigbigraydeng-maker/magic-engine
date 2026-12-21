# 证据 · 2026-12-11-ledger-expire-overdue-cards · 2026-12-22
fetched_at: 2026-12-22T09:48+1300
查了什么：主干上到期日早于 2026-11-27 且仍为 decided/done 的卡
数字：9 张。8 张是改动单 4214 正文「收尾更正」列出的冻结字段含「 #」而整张退回的卡；另 1 张（2026-11-22-ads-automation-switches）是批量处理之后才进主干
来源/命令：grep docs/ledger/*.md 的 status 和 verify_by；gh pr view 4214 --json body
结论：不成（按判据「这批卡都已是 expired」）。主体批量处理已做（改动单写明 1591 张），只剩这几张尾巴

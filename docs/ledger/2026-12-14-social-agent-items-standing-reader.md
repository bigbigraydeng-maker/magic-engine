---
id: 2026-12-14-social-agent-items-standing-reader
title: 社媒总管分给 AI 的事（运行记录 agent_items）要有一个固定读者，不能靠某个窗口开着
status: done
owner: agent
decided_on: 2026-12-14
source: session:2567514d
verify_by: 2026-12-16
verify_how: ①12-15 07:25 那一轮的 cron_run_logs（job_name=social-line-selftest）summary.agent_items 不为空。②已定下固定读者（例如待办大屏每天刷新时读它，列成「AI 窗口」的条目）并写明由哪个窗口做、哪天上线；没定就把原因写进 check_note，当天定。
done_on: 2026-12-15
done_ref: doc:docs/ledger/evidence/2026-12-14-social-agent-items-standing-reader--2026-12-15.md
check_note: 12-15 定了固定读者：待办大屏每天的刷新任务，由 169 窗口派人办。12-16 夜巡再看一眼大屏接口里 social-agent- 条目的来源日期是不是 12-16，是才算定时刷新自己跑了。
---
缺口是 169 号窗口 12-14 读代码时指出的：消息不再推给 PM 之后，没有任何程序、定时任务或技能去读 agent_items，图文被拦、自测断站、脸书判「未知」会死在记录里。
过渡：169 每天中午读一次，只在它窗口开着时有效。
164 的建议：待办大屏的刷新技能本来每天就跑，让它顺手读当天那一行，不另建程序。等 12-15 第一轮真跑过再动手。

---
id: 2026-12-14-social-steward-only-pm-asks
title: 早上那条「社媒总管」只写必须 PM 本人做的事，没有就一句「今天不用你动手」；AI 该办的进运行记录，Facebook 不再按记录上的日期误报「授权已过期」
status: done
owner: agent
decided_on: 2026-12-14
done_on: 2026-12-14
done_ref: commit:4a14b7d601a0
source: session:2567514d
verify_by: 2026-12-18
verify_how: 读 cron_run_logs 里 job_name=social-line-selftest 12-15 到 12-18 每天 07:25 那几行的 summary。①line_sent 第一行以「社媒总管｜」开头，正文只可能出现四种事（审片、点周卡、重新连一次某平台、开着电脑和 Chrome）或「今天没读到」，没有「图文」「自测」「授权已过期」。②12-15 到 12-17 没有这四种事时正文只有一句「今天不用你动手」；12-18 是批卡日，周卡还没点就该有「点周卡」一件，带链接。③agent_items 不为空且逐件写了归谁办不了的原因，跟同一行 steward 里的数对得上。④Facebook 的短词是「通」时 used_after_expiry_at 有时间。四样都对才 verified。
check_note: 12-20 读 social-line-selftest：12-15/16/17 第一行都是「社媒总管｜…今天不用你动手」，12-18 有「点周卡」一件带链接，12-19 同；Facebook used_after_expiry_at 每天有时间，agent_items 每天 19 到 22 件。第③项「逐件写原因」字段名没认准，没判，不翻
last_checked: 2026-12-20
---
起因：PM 12-14 说「这个问题持续没有修复好」。当天推给他 2 件事共 40 项，逐项查没有一件必须他做：片客户已开 AI 审片；图文 20 件最早 12-24，是 AI 还没审；脸书「已过期」是误报；YouTube 那几条是片名对不上纪录片，设计上就不发。
做法：谁审片看客户自己的开关；图文、YouTube、自测断在哪一站、要核的授权都写进运行记录 agent_items；读不到照实说，不说「不用你动手」。规则见 docs/specs/2026-12-07-social-steward-and-documentary-link-window.md 第 2 节。
上线：改动单 4247，12-14 09:50 合进主干，线上 09:52 构建的那一版已带上（09:58 读回），真环境第一轮是 12-15 07:25。没改：发布、授权、排期、客户设置一项没动；设置页和今日待办邮件里同一条误报见 2026-12-14-facebook-expiry-date-false-alarm-elsewhere。
谁读 agent_items：暂由 169 每天中午读当天 07:25 那一行，逐件派人或关掉；只在 169 窗口开着时有效。长久读者未定，见 2026-12-14-social-agent-items-standing-reader。
按 §11：频率 高（每天推）/ IMPACT 高（给错误信号）/ 收入 低 → P1。风险 A 级（合并闸按一个护栏测试文件定的，内容只改提醒）。搬到新版要带走什么：提醒只写必须本人做的事，其余归 AI。

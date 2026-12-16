---
id: 2026-12-04-crm-three-states-weekly-report-built
title: CTS 规矩第 2 件已做：周一跟进周报加上三个状态和电话名单，回来满 30 天的客人回到用信跟
status: verified
owner: agent
decided_on: 2026-12-04
source: session:96dc6edf
verify_by: 2026-12-14
verify_how: 12-14 周一看 hello 邮箱那封跟进周报和这次运行记录：①最上面有打电话/用信跟/已订三个数和分三组的电话名单；②三个数跟同天本机脚本相差不超过 5%（已订、同行两项的已知差别见改动单 4067 的当场试跑）；③运行记录没有报错。不成先看运行记录哪一步出错。
done_on: 2026-12-04
done_ref: pr:4067
last_checked: 2026-12-14
check_note: 12-14 周报已发且运行无报错；打电话、用信跟与本机脚本相差在 5% 内，已订差异是已知项
verified_ref: doc:docs/ledger/evidence/2026-12-04-crm-three-states-weekly-report-built--2026-12-14.md
---
排期卡：2026-12-04-cts-rules-three-states-into-weekly-report（在 4066 里）。12-04 09:36 当场试跑：打电话 108、用信跟 1313、已订 67，本机脚本 106 / 1326 / 58。
已订多出的是有付款阶段、没订单的客人，推不出回程日；等付款邮件自动登记订单补齐后再看。核对一致后停掉本机定时任务 cts-weekly-ops 的周一分池部分。

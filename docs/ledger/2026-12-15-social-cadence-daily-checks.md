---
id: 2026-12-15-social-cadence-daily-checks
title: 社媒发布节奏每天核对（收集 8:20、核对 8:40）自动跑起来，大屏出现「发布节奏」一条
status: done
owner: pm
decided_on: 2026-12-15
source: session:35a28992
verify_by: 2026-12-17
verify_how: 看 12-16 和 12-17 两天 ~/.claude/social-cadence/facts/ 都有当天文件，大屏 cadence-gap 条目的核对日期是当天，两个任务 lastRunAt 都在当天早上；没有就写没跑成并查原因
done_on: 2026-12-15
done_ref: doc:scripts/social-cadence/README.md
last_checked: 2026-12-22
check_note: 12-22 核：facts 有 12-16、12-17 两份，收集任务 12-16 起运行 succeeded（12-17、12-18 两天因额度用完 failed）；大屏 cadence-gap 条目的核对日期没读到，判不了（交 PM 看大屏该条）
---
登记表和脚本在 scripts/social-cadence。每天条数目标 PM 还没定（登记表里是 null），所以大屏只显示「目标未定」和实际数。

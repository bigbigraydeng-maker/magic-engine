---
id: 2026-12-15-todo-board-cleanup-automation
title: 客户待办大屏清理 P1 到 P3，办完和过时的条目以后自动拿掉，到期的只读核对自动做
status: done
owner: pm
decided_on: 2026-12-15
source: session:2b708a29
done_on: 2026-12-15
done_ref: pr:4262
verify_by: 2026-12-16
verify_how: 看 12-16 早上 7:30 那次大屏刷新的运行记录。跑了清理脚本、核了到期条目、大屏读回条数一致 → 成；跳过了这一步或报错 → 不成。
last_checked: 2026-12-22
check_note: 12-22：PR 4262 已合并；12-16 07:32 大屏刷新运行 succeeded，但运行记录无清理/读回摘要，夜巡没读会话内容，判不了；交 PM
---
12-15 上午清过一轮，大屏总条数少了十五条；当天手动跑过一次刷新任务，脚本执行了，删掉的没有长回来。
做法写在本机技能 me-todo-board-refresh 的「机械清理和到期自己核」一节，脚本 board_clean.py。
不发消息、不改广告、不改客户数据。

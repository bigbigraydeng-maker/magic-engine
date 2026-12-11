---
id: 2026-12-09-ledger-tidy-auto-no-pm-ask
title: 窗口收尾不再问 PM「合了/开了/写了」，本机散落的台账卡改成每天 21:30 自动清理
status: failed
owner: agent
decided_on: 2026-12-09
source: session:e00dc2ec
verify_by: 2026-12-10
verify_how: 看本机 ~/.claude/window-discipline/cache/tidy-ledger.log 有没有 12-09 21:30 左右那次「完成：」一行；有且没有 ERROR 行算成；没有就先查 launchctl print gui/$(id -u)/com.magicengine.ledger-tidy 的 last exit code
done_on: 2026-12-09
done_ref: doc:docs/ledger/notes/2026-12-09-ledger-tidy-auto-no-pm-ask.md
last_checked: 2026-12-11
check_note: 首晚 12-09 因拉主干失败没清理；12-10 那次已跑成
verified_ref: doc:docs/ledger/evidence/2026-12-09-ledger-tidy-auto-no-pm-ask--2026-12-11.md
---
PM 12-09 原话「今后不要问我了，到时间定期自己清理就好」。改的都是本机文件（不在仓库）：收尾提醒脚本、每日清理脚本、本机定时任务。
当场试跑：手动正式跑一次存档 6 张旧副本、补交 6 张（改动单 4157），定时任务立即运行一次。细节见 done_ref 笔记。

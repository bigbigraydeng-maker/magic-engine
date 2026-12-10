# 收尾不再问 PM + 散落台账卡每日自动清理（2026-12-09）

PM 原话：「你来 check 这个问题。另外，像这种问题能不能做成自动化的？今后不要问我了，到时间定期自己清理就好」。

## 改了什么（都在本机 ~/.claude/window-discipline/，不在仓库）
- `wrap-up.sh`：有没提交的文件时，不再让 agent 把「合了 / 开了 / 写了」三选一抛给 PM；改成 agent 自己判自己办，别的窗口的文件不碰。
- `lib.sh`：`.claude/launch.json`（本机预览配置）不再算欠账。
- 新增 `tidy-ledger.sh` + 本机定时任务 `com.magicengine.ledger-tidy`（每天 21:30 NZ）：
  - 主干已有同样内容或主干更新 → 搬进 `tidy-archive/<日期>/`（不删，可找回）
  - 跟开着的改动单里一模一样 → 不动，等合
  - 24 小时内有人改过 → 不动
  - 哪里都没有、24 小时没人改 → 从最新主干开一张「补交台账卡」改动单，开成后本地存档
- 主检出 `.git/info/exclude` 加 `docs/clients/yiju-nz/`、`supabase/.temp/`（只属于本机、不提交）。

## 当场试跑（12-09 09:13–09:17 NZDT，手动正式跑）
- 存档 6（主检出里 5 张旧卡 + 1 份笔记，主干都已有同样或更新的版本）
- 在改动单 4154 里等合 3；24 小时内有人改 6（含 tradeplus 卡，09:04 刚被改过）
- 补交 6 → 开出改动单 4157
- 定时任务装好后立即运行一次，结果见本机日志 `cache/tidy-ledger.log`

## 回滚
`backups/wrap-up.sh.bak-20261209`、`backups/lib.sh.bak-20261209`；停定时：`launchctl bootout gui/$(id -u)/com.magicengine.ledger-tidy`。

# 长任务复盘与经验文件：装在哪、怎么撤

- 经验文件 `~/.claude/lessons.md`（全局位置：所有项目都读得到；本仓库公开，经验不进仓库）
- 复盘技能 `~/.claude/skills/session-retro/`（含 `check.py`：超 30 条、出现两次未升级会报错）
- 两个钩子的脚本 `~/.claude/retro/hook.py`；登记在 `~/.claude/settings.json` 的 `PreCompact` 和 `SessionStart`
- 全局 `~/.claude/CLAUDE.md` 末尾新增一节「长任务复盘与经验」
- 撤回：改动前备份在 `~/.claude/backups/session-retro-20261213/`

当场试跑（2026-12-13）：新开的无工具窗口主动引用了经验编号并照做；压缩前钩子在另一个真实窗口压缩时写出了草稿；开窗钩子输出正常；原有钩子逐项比对未变。

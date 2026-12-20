# 证据 · 2026-12-13-session-retro-lessons-every-window · 2026-12-20
fetched_at: 2026-12-20T21:40+13:00
查了什么：本机 ~/.claude/projects 下 12-18 以后改过的窗口记录里，有多少份含「这次相关的经验是第」。
数字：4 份（含本夜巡窗口自己 1 份，其余 3 份是别的窗口）。
来源/命令：find ~/.claude/projects -name '*.jsonl' -mtime -2 | xargs grep -l 这次相关的经验是第
结论：成。新开窗口会主动引用经验编号。

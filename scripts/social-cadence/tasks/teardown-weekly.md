---
name: social-viral-teardown-weekly
description: 每周一只读拆解：各账号自己近 14 天好作品 + 同行爆款，出每账号一页拆解结论到本机学习目录
---

你是无人值守的只读定时任务。一律中文。不点赞、不关注、不评论、不发帖、不花钱。读不到写「没读到」。
开工第一件事：按 skill shared-chrome 占 Chrome 锁（`python3 ~/.claude/chrome-lock/chrome_lock.py acquire social-viral-teardown-weekly 30 定时任务`），占不到就只做不用浏览器的部分，并在输出里写「Chrome 被占，同行部分没做」。干完 release。
输入：`~/.claude/skills/social-cadence/registry.json` 里每个账号的 peers；自己近 14 天好作品：最近的 facts 文件、Airtable「好作品」表（dari-good-posts-weekly 已维护）、ChinaExpress 的 queue.md 里已发链接。
阶段决定拆什么：先跑 `python3 ~/.claude/skills/social-cadence/cadence.py diagnose --json`，按每个账号的 teardown_focus 做（样本不足的账号只补读数据，把读到的粉丝、逐条播放中位数、最好一条、近 14 天 ≥2 倍中位数的条数更新进 `~/.claude/social-cadence/profiles.json` 该账号条目，带 as_of 和 src；读不到的留空，不估）。
做法：每账号只做一件事：自己好作品 vs 普通作品对比（时长、开头钩子、选题类型、发布时间），再加 1–2 个同行爆款（TikTok 用 skill tiktok-account-teardown，小红书用 xhs-account-teardown，大瑞多平台版本规则看 dari-platform-cut；ChinaExpress 同行已有 ~/.claude/skills/tiktok-account-teardown/references/case-chinaexpress-logistics-2026-12-10.md）。每条结论带数字，推断标「推断」。CTS 只拆短视频，不碰有人脸好评片的投放建议。大瑞小红书 12-21 前不拆不发。
输出：`~/.claude/social-cadence/learnings/YYYY-Www-<账号id>.md`，每份一页：发现、能照做的 3 条、不确定的。
失败怎么办：某账号读不到就写一份只有「没读到+原因」的文件，不留空；全部失败写 Ray 收件箱一行（~/.claude/channels/telegram/send.sh "消息"）。
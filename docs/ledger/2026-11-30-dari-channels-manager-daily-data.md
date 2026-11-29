---
id: 2026-11-30-dari-channels-manager-daily-data
status: done
verify_by: 2026-12-01
verify_how: 看 Dropbox「Reelsmate/大瑞视频号运营/每日数据/2026-12-01.md」是否由 12-01 早上 9:18 的定时任务「dari-channels-daily-data」自动生成，且「视频数据总表.csv」多了 12-01 的行
---

# 大瑞视频号（大瑞商业AI海外推广）由 Claude 当运营经理，每天自动拉数据

- PM 11-30 原话：「开始扮演大瑞 IP 视频号的 manager 角色，定时去拉取视频号上面的数据，以及统筹整个大瑞商业 AI 这个账号所有的运营」。
- 做法：本机定时任务 `dari-channels-daily-data` 每天 9:18 用 Chrome 打开视频号助手（电脑微信快捷登录），只读抓视频数据、关注者、评论、私信，写进 Dropbox `Reelsmate/大瑞视频号运营/`；有新的要回评论、登录掉了、周一周报才推 Telegram。
- 11-30 当场试跑一次：登录成功、5 条近期视频和关注者数据写入、评论比对正常。
- 边界：发视频、回评论、回私信、改主页都要大瑞每次点头，定时任务只起草不发。
- 这是大瑞个人 IP 的运营，不是 ME 平台功能；没有写进仓库代码。

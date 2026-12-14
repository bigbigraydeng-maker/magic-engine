# 2026-12-04-academy-apply-cv-and-notify-cc · 详细记录

公开版记录（2026-12-04 整理）：同学姓名已隐去；原文只在本机 docs/clients/_ledger-private-notes/2026-12-04-academy-apply-cv-and-notify-cc.md（不进公开仓库），新记录追加到那份。卡片：docs/ledger/2026-12-04-academy-apply-cv-and-notify-cc.md

- 起因：报名到上课要走五步，每步靠人手推；意向表不收简历，事后回信去要，回的人少。
- 已做（学院网站私有仓库 magic-academy-site，分支 apply-cv-and-notify-cc，提交 7df23d1、df5f112）：/apply 加选填的简历（PDF/Word，5MB 以内）、AI 作品链接、GitHub 地址（只认 github.com）。简历只作为附件随通知邮件发到 hello@，网站和数据库都不保存；两个链接只在邮件里。
- 「第一期新报名」通知邮件抄送 Worker 变量 ACADEMY_NOTIFY_CC 里的地址，地址不写进代码。请求体上限从 1MB 调到 6MB。
- 验证：新增测试和原报名测试全过；另有 1 条页面测试和一批类型报错在没改动的基线上同样存在。
- PM 回「上线」后部署（版本 93e53bdf，加 GitHub 栏后为 a68a0205）；线上用 hello@ 交测试申请，通知邮件带上附件和链接，测试记录已删。抄送没有在线上造假报名去试（会真发给对方）。
- 没做：「给座位后自动发邀请信」和「课前两天自动清单」，等 PM 看完效果再定。
- 12-04 已给没交简历的同学发提醒，已交简历的发了上课邀请。

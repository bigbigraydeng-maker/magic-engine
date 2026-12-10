---
id: 2026-12-10-oztop-offboarding-stop-all
title: Oztop 已不是客户：老版 ME 里客户状态改成已归档（只停不删），钥匙、授权、广告账户、代码里写死的名字等 5 件留给 PM 拍板
status: decided
owner: pm
decided_on: 2026-12-10
source: session:ef17b2ec
verify_by: 2026-12-17
verify_how: 12-14 周一之后，cron_run_logs 里 blog-weekly、prescription-weekly、simaqian-reputation-weekly 这几次运行的摘要里不再出现 Oztop 的客户号；clients 表里 Oztop 仍是 archived
---
PM 12-10 原话「Oztop：这个客户已经没有了，关掉他所有的信息」。已做（可撤回）：clients.client_status active→archived，改回 active 就恢复。新版 ME、本机定时任务、日历里都没有在跑的 Oztop 项目；待办大屏 12-10 已去掉。
没做、等 PM 拍板：①Oztop 官网插件里存着 ME 数据库总钥匙（要整体换钥匙）②Oztop 官网管理后台的应用密码、谷歌搜索控制台授权、2 把 API 钥匙、3 个客户门户账号是否撤销 ③Oztop 脸书广告账户还有没有在投（本窗口读不到，要在广告管理工具里看）④代码里周报/今日待办写死了 Oztop（FOCUS_CLIENT_IDS），要改一行代码才拿掉 ⑤历史数据删不删。
旧卡 2026-09-27-oztop-auto-title-damage、2026-10-20-oztop-wp-app-password-rotate 已注明不再做。

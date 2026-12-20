---
id: 2026-12-12-xhs-multi-account-browser-publish
title: 小红书多账号用浏览器发布：一个号一个 Chrome 用户，发前核号，每天自动查登录
status: done
owner: pm
decided_on: 2026-12-12
source: session:1913e2db
verify_by: 2026-12-19
verify_how: 大瑞和 NZ Gift Station 两个号在登记表里都是「已核」（填了小红书号、连接名、编号）；体检任务 xhs-login-check 最近一次运行两个号都是 ok；大屏上没有 xhs-login- 开头的条目，或只剩真实掉登录的
done_on: 2026-12-12
done_ref: doc:docs/ledger/notes/2026-12-12-xhs-multi-account-browser-publish.md
check_note: 12-20 读 ~/.claude/xhs-accounts/health-latest.json（12-19 18:13Z）：大瑞 ok；NZ Gift Station 状态是「浏览器没连上」，不是 ok，所以不翻成
last_checked: 2026-12-20
---
大瑞和 NZ Gift Station 两个小红书号，用浏览器发帖前都会先核对账号，12-12 晚两个号都在真浏览器里核过，现在是「已核」。
登记表和做法放在本机 ~/.claude/（skill xhs-multi-account），不进公开仓库；每天 7:10 自动查一遍登录，掉了就提醒到 ME 客户待办大屏。
动手前要先占住 Chrome（锁），每一步动手前都重新核号；大视频上传整段占住 Chrome，分小块、每块之间要有间隔（起因见卡 2026-12-12-chrome-shared-browser-selection-misroute）。
发帖：大瑞的号按常设授权五个条件发；客户的号要客户在选稿台确认，再加 PM 本人点头。
细节和试跑记录：docs/ledger/notes/2026-12-12-xhs-multi-account-browser-publish.md

---
id: 2026-09-27-deploy-not-live-todo
title: 合进主干的代码超过 30 分钟没上线正式网站，今日待办就出一条「正式网站已经 X 小时没换上新代码」，写明从哪个 PR 起没上线
status: expired
owner: pm
decided_on: 2026-09-27
source: session:a853a3c2
done_on: 2026-09-27
done_ref: pr:2074
verify_by: 2026-10-01
verify_how: PR 合并上线后打开今日待办页面，主干正常时不出现这条也不出现「上线检查自己没跑成」（后者出现 = 生产里 GitHub 钥匙或 Render 变量读不到，要修）；能一次性复现时，在主干上线失败期间页面出现这条且链接打开是 crazycontent 的上线记录
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：夜巡 12-04：PR 2074 MERGED(09-26)；检查代码 deploy-health-items.ts 自 09-27 起没改过，靠线上的 RENDER_GIT_COMMIT 和 GitHub 钥匙问主干差几个提交，这两样夜巡读不到；今日待办页要登录。11-27 和今晚两次判不了，交 
---
起因：2026-09-25 一次合并把主干编译搞坏，约 7 小时每次上线都失败，正式网站停在旧版，没人发现。
检查代码在 src/lib/pm-todo/deploy-health-items.ts，挂在今日待办的基础设施检查里；子牙审一轮，意见全改。
已知缺口：早上邮件一天只跑一次，9-25 那种白天坏、晚上前修好的断档邮件抓不到，只有页面看得见；每小时主动推送待 PM 排优先级。

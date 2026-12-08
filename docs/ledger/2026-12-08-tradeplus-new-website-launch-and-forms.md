---
id: 2026-12-08-tradeplus-new-website-launch-and-forms
title: TradePlus 新网站切到正式域名，询价表单真发邮件到仓库邮箱
status: decided
owner: agent
decided_on: 2026-12-08
source: doc:docs/ledger/notes/2026-12-08-tradeplus-new-website-launch-and-forms.md
verify_by: 2026-12-11
verify_how: 先查旧主机是否已放手（curl -sI https://tradeplusflooring.com.au 响应头不再带 x-render-origin-server，且 Cloudflare Pages 自定义域名能加成功）；没放手=继续催 Chris/Pedro，不切。放手后再查：Chris 是否已点 Cloudflare 验证信（Cloudflare 后台 Email Routing 目的地址 order@ 显示 Verified；没点之前询价只转到 hello@，标题带 NOT DELIVERED）；打开 tradeplusflooring.com.au 和 www 两个地址都是新网站、带锁；交一张测试询价，hello@ 收到带 [TEST] 的邮件，存档里有这条且 email_status=sent；随机抽 5 个旧网址都 301 到对应新页；公司邮箱照常收信
---
PM 12-08 回「你来设计表单也切换过来」：域名解析搬到 ME 的 Cloudflare，询价表单发 order@、密送 hello@。
当晚上线后回退：旧主机 Base44 还认领着域名，已改回旧站，公司邮箱没动。
要上线须先让 Base44 断开该域名；已请 Chris 删并在 Base44 提工单，等回复后重切。细节见 source 笔记（原 session:eddcf9ad）。

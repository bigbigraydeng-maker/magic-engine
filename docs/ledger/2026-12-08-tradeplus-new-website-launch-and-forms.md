---
id: 2026-12-08-tradeplus-new-website-launch-and-forms
title: TradePlus 新网站切到正式域名，询价表单真发邮件到仓库邮箱
status: decided
owner: agent
decided_on: 2026-12-08
source: session:eddcf9ad
verify_by: 2026-12-11
verify_how: 先查旧主机是否已放手（curl -sI https://tradeplusflooring.com.au 响应头不再带 x-render-origin-server，且 Cloudflare Pages 自定义域名能加成功）；没放手=继续催 Chris/Pedro，不切。放手后再查：Chris 是否已点 Cloudflare 验证信（Cloudflare 后台 Email Routing 目的地址 order@ 显示 Verified；没点之前询价只转到 hello@，标题带 NOT DELIVERED）；打开 tradeplusflooring.com.au 和 www 两个地址都是新网站、带锁；交一张测试询价，hello@ 收到带 [TEST] 的邮件，存档里有这条且 email_status=sent；随机抽 5 个旧网址都 301 到对应新页；公司邮箱照常收信
---
PM 12-08 回「你来设计表单也切换过来」。做法：域名解析搬到 ME 的 Cloudflare（记录原样照搬，备份在客户文件夹 onboarding/dns-backup-crazydomains-2026-12-08.txt，回滚=名称服务器改回 crazydomains）。
表单：网页提交 → Pages 小程序存进 Cloudflare KV「tradeplus-leads」→ 邮件小程序 tradeplus-mailer 发 order@，密送 hello@。代码在客户文件夹 new-site/functions、new-site/mailer（不进仓库）。
PM 回「不升」：免费版，12-08 已让 Cloudflare 给 order@ 发验证信（PM 回「发」）。12-08 20:38 NZDT 新站上线，测试信两封到 hello@。
搬到新版要带走什么：表单收件存档以后改接新版 ME 客户系统（新版目前没有网站表单入口）。
12-08 晚回退：上线后网站在新旧之间来回跳（PM 发现「链接失效」）。查实新网站自己的 133 个内部链接全通；根因是旧网站的主机（Base44，跑在 Render 上）还在 Cloudflare 那边「认领」着这个域名，流量被它截走，我们这边的设置被绕过。
已把两条网址解析改回原样（主域名 A 216.24.57.1、www CNAME base44.onrender.com，都不走代理），删了 Pages 自定义域名和中转小程序 tradeplus-edge；三次实测都稳定打开旧站，公司邮箱 MX 没动。
要上线必须客户先在 Base44 应用设置里删掉自定义域名 tradeplusflooring.com.au。之后重加 Pages 自定义域名、两条记录改成代理 CNAME → tradeplus-preview.pages.dev 即可。
12-08 晚 PM 亲自发出请 Chris 在 Base44 删域名的邮件（回在 11-27 域名交接那封里，已在 hello@ 已发送里核到）。等 Chris 回信后重切。
12-08 晚 PM 回「注册」「发」：用 hello@ 谷歌登录注册了 Base44 账号（免费），提交了工单（类型 Domain，请断开删除 tradeplusflooring.com.au 和 www），工单列表里显示 Open。查回复：app.base44.com/support/conversations（hello@ 登录）。
12-08 晚 Base44 客服回：自助接管要先从旧项目上下线，已转内部团队，要所有权证明。PM 回「发」后已在工单贴官方登记处查到的注册人（TRADEPLUS FLOORING PTY LTD，ABN 13695789970）和 Cloudflare 域名服务器，并说明只要断开、不在 Base44 接新站（不买 Starter）。

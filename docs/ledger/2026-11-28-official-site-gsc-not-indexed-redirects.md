---
id: 2026-11-28-official-site-gsc-not-indexed-redirects
title: 官网旧 .com.au 地址 404 改成跳对应新页、http 统一跳 https，已上线，等谷歌验证结果
status: done
done_on: 2026-11-30
done_ref: doc:docs/ledger/2026-11-28-official-site-gsc-not-indexed-redirects.md
owner: pm
decided_on: 2026-11-28
source: session:e5945d2a
verify_by: 2026-12-28
verify_how: 打开 GSC 两个资源的「网页编入索引」，看这四项的「验证」列：.co.nz「备用网页有适当规范」，.com.au「404」「已抓取未收录」「谷歌另选规范」。都是 Passed 算成；Failed 就点进去看还剩哪些网址，再对照改动单 36 的清单补跳转；还在 Started 就再等两周
---
GSC 2026-11-28 未收录清单与逐个处理方式在官网仓库 magic-engine-dev/magic-engine-jundong-collab 改动单 36（只改 deploy/nginx.conf）。
.com.au 全站由 Cloudflare 带路径跳到 .co.nz，修复只在 .co.nz 的服务器配置。app./portal. 后台登录页的屏蔽/不收录是有意的，不处理。
上线要 Jundong 在 AWS 换 nginx.conf 并先跑 nginx -t（本机没真 nginx 验过语法）。
2026-11-30 上线实测：两个域名 20 个旧地址都 301 到对应新页，.com.au 两跳后落到 200；http 跳 https；故意保留的 404 仍是 404。同日点了上面四项验证修复（显示 Started），/en/insights/ 已请求编入索引。

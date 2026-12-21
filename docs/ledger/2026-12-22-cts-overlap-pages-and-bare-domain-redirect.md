---
id: 2026-12-22-cts-overlap-pages-and-bare-domain-redirect
title: CTS 官网重叠页合并（苏州、签证）和裸域名跳转到 www
status: done
owner: agent
decided_on: 2026-12-22
source: session:483c1648
verify_by: 2027-01-19
verify_how: 线上旧苏州园林文章一步 301 到新文章；签证博客的规范地址是签证主指南；裸域名的 robots.txt 返回 301 或 308 到 www；再看合并后 28 天签证主指南和苏州新文章的点击有没有比合并前少，少了就查原因
done_on: 2026-12-22
done_ref: doc:docs/ledger/evidence/2026-12-22-cts-overlap-pages-and-bare-domain-redirect--2026-12-22.md
---
定了：旧苏州园林文章并进新文章并 301；签证博客规范地址指向主指南；签证问答页保留独立收录（它的搜索来源是港澳签证、申请流程，跟主指南不同）。
网页部分：chinatravel 仓库 339 号改动单 12-22 已合并上线，线上跳转、规范地址、站点地图都实测过。
裸域名：PM 12-22 同意后关掉 Cloudflare 的 Bot Preference Sync 开关，robots.txt 实测已 301 到 www；要退回就把开关打开。
后续：1 月 19 日看合并后 28 天的点击。

---
id: 2026-12-09-parkhomes-riverside-subdomain-dns
title: Park Homes 的 Riverside 社区网站接到 riverside.parkhomes.nz，三条域名记录已加，已回信 Jason
status: verified
owner: agent
decided_on: 2026-12-08
source: session:9ed7399a
done_on: 2026-12-09
done_ref: doc:docs/clients/parkhomes/CLIENT.md
verify_by: 2026-12-12
verify_how: 打开 https://riverside.parkhomes.nz 能看到 Jason 的 Riverside 社区网站且带锁；parkhomes.nz 官网仍返回 200。打不开先看 Jason 是否回信说验证没过（可能要补记录），再查 dig 三条记录还在
last_checked: 2026-12-12
check_note: 子域名 200 且证书有效，官网 200，域名记录都在
verified_ref: doc:docs/ledger/evidence/2026-12-09-parkhomes-riverside-subdomain-dns--2026-12-12.md
---
Jason 12-08 来信，请在 parkhomes.nz（ME 自管的 Cloudflare，bigbigraydeng 账户）加三条记录，把 Riverside 社区网站（ChatGPT 建站）挂到 riverside 子域名。PM 回「加」。
12-09 加了：CNAME riverside → custom-domains.chatgpt.site（不走代理）+ 两条验证 TXT；1.1.1.1、8.8.8.8 和 Cloudflare 权威服务器都查到了，官网 200，原有记录没动。
PM 12-09 回「发」，已从 hello@ 回在原邮件下发给 Jason。
顺带发现：11 月给 hello@ 的 Cloudflare 邀请没接受、11-30 过期，hello@ 看不到这 8 个域名；重新邀请被本机安全检查拦下，没做，等 PM 决定。
搬到新版要带走什么：无（纯域名设置，不涉及老版 ME 功能）。

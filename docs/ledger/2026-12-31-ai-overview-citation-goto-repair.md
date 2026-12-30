---
id: 2026-12-31-ai-overview-citation-goto-repair
title: 谷歌 AI 摘要「有没有引用客户」改准——来源被谷歌藏起来时写「不知道」，不再当成 0
status: decided
owner: agent
decided_on: 2026-12-31
source: doc:docs/ledger/2026-11-23-dataforseo-serp-real-domain-and-city-code.md
verify_by: 2027-01-04
verify_how: 看 2027-01-04 自动跑的 keyword-snapshots-weekly 回执里 ai_overview_citations——resolved_links 大于 0、errors 为空，且最近一期 unknown 少于 with_overview 的一半才算成；再抽 3 个词核对库里来源是真实网址
---
11-23 那次只还原了普通排名的谷歌跳转链接，AI 摘要的来源漏了；11-09 起部分、12-14 起大部分来源认不出，被记成「没引用」。
修法：用 DataForSEO 官方的跳转链接转换接口补查（每 100 条链接 US$0.001），每周任务里自动补最近 35 天；没还原出来的单独计数。
还没用真实接口跑过：开发环境没有生产密钥。合并上线后由管理员入口先演练、再补跑一次。

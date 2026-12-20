---
id: 2026-12-08-seo-meta-pr-double-quoted-titles-unreadable
title: 客户网站文件里用双引号写的标题，自动改标题的替换程序认不出，这几页永远改不了
status: done
owner: agent
decided_on: 2026-12-08
source: session:5c703a1c
verify_how: 修完后跑一次不改网站的演练，这 3 页不再报 slug_not_in_file，能读出旧标题和旧摘要；再看修完后第一轮周任务里这 3 页若被选中，回执不再是 slug_not_in_file。只要还有 1 页读不出就算没成。
done_on: 2026-12-10
done_ref: pr:4162
last_checked: 2026-12-20
check_note: 12-20 本机跑 vitest src/lib/seo-meta：19 个文件 281 条通过，含双引号用例；3 个真实页的不改网站演练和周任务回执没跑，判不了
---
已查清原因，没开工，等 PM 点头再修。网站数据文件里标题或摘要含撇号时用的是双引号，而 src/lib/seo-meta/cts-meta-pr.ts 的替换只认单引号。
表现：程序先说这页能改，真替换时换不进去，回执报 slug_not_in_file，白占每周 3 页名额中的一页。
已知受影响 3 页：terracotta-warriors-history、xian-street-food-adventure、beijing-hutong-culture。
出处：改动单 4128 正文「只读调查」一段；相关卡 2026-12-08-seo-meta-cycle-rewrite-on-fact-block。
PM 2026-12-10 回「修双引号」。修法：两种引号都认，写回统一用单引号；在全部真实网站文件上比对，15 页从读不出变成读得出，其余 87 页读出内容不变。

---
id: 2026-12-15-fact-check-plain-words-are-not-ships
title: 核对团目录时，「you cruise」「then cruise」这类普通词不再被当成游轮名；紧挨在 cruise 前面的船名写错照样拦
status: verified
owner: agent
decided_on: 2026-12-15
source: session:2567514d
verify_by: 2026-12-16
done_on: 2026-12-15
done_ref: pr:4261
verify_how: ①老版 ME 库 cron_run_logs 里 reel-scheduled-go-public 合并上线后的第一轮，summary.standing.results 里工单 ac236b77 不再是 blocked，授权状态是 armed。②12-16 18:30 后未登录打开那条 Facebook Reel 看得到。③同一天没有别的片因为这次改动从拦变放（对照 standing.results）。
last_checked: 2026-12-16
check_note: ①③ 12-15 已核；② 熊猫片 12-16 18:05 公开，18:45 不登录打开看得到
verified_ref: doc:docs/ledger/evidence/2026-12-15-fact-check-plain-words-are-not-ships--2026-12-16.md
---
改动只有 src/lib/social/weekly-loop/fact-claims-en.ts 的停用词：you、we、they、who、ll、to、and、then。I、will、may、can、or 也可能是船名的一部分，没加，这些写法（还有「you'd cruise」）仍会被拦。
真实文案改前改后对比（12-15，库里全部带 cruise 的 47 段：短视频文案、画面字幕、图文、留言回复）：识别有变化的 2 段；判定从拦变过的只有 ac236b77 这 1 段，图文 240460fe 前后都是过。
不会再被碰巧拦下的写法：「Board the Victoria, then cruise…」，船名没有紧挨着 cruise，这条规则本来就认不出，以前是错报「then」才拦下。
①已核（12-15 11:02 那轮）：ac236b77 从 blocked 变 armed，原因 all_gates_pass；同一轮别的片没有从拦变放。② 12-16 18:45 已核：那条片 18:05 公开，不登录打开看得到，文案就是原来被拦的那句。
这次没改、以后还会碰到：「Three Gorges cruise」会认成船名「Gorges」，「Huangpu River cruise」会认成「Huangpu」，现有测试写明前一种是现状。还没排期的 6149a614、812221fd 用到了前一种。 谁定的：169 号窗口按 PM 12-10 的代码常设授权定。按 §11：频率 中 / IMPACT 高 / 收入 中 → P2，限时 12-16 12:00 前。

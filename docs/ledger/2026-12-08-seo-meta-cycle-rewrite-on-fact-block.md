---
id: 2026-12-08-seo-meta-cycle-rewrite-on-fact-block
title: 每周自动改标题被事实核对拦下后，带着理由让 AI 重写一次再过同一道核对
status: done
owner: pm
decided_on: 2026-12-08
source: session:5c703a1c
verify_by: 2026-12-15
verify_how: 上线后第一轮周任务（周一）跑完，看 cron_run_logs 里那一轮 seo-meta-cycle-step4-applied 的 applied 是否 ≥1，并逐页人工核对改出来的标题和摘要文字跟旧文案事实一致（看文字本身，不看回执全绿）；同时记下 rewrite 汇总里重写几页、救回几页。applied 为 0 时写清每页两稿各卡在哪，样本只有一轮也照实判。
done_on: 2026-12-08
done_ref: commit:527bbd6b35d5d1dffc9454d3aed3bb57a7fe86e9
last_checked: 2026-12-22
check_note: 12-22：生产 cron_run_logs 夜巡读不到，applied 数和逐页文字核对都未做，判不了；连续判不了，交 PM
---
PM 2026-12-08 在统筹窗口回「修」（开发授权，不是合并授权）。闸没放宽：阈值、保护页名单、数据闸都没动。
当场试跑用的是流程自带的演练入口加真实网站文件，模型和判官是替身；真模型写的重写稿能不能过真判官，只有第一轮真跑才知道。
另查清：terracotta-warriors-history 这类页读不出来，是因为网站文件里标题用了双引号而改文件的程序只认单引号，本轮没修。
搬到新版 ME 要带走什么（功能、各道闸、配置、数据、CTS 专属口径、新版缺口、老版底数和教训）：见 docs/ledger/notes/2026-12-08-seo-meta-cycle-rewrite-on-fact-block.md。

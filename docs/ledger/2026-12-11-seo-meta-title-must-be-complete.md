---
id: 2026-12-11-seo-meta-title-must-be-complete
title: 自动改标题加一道检查：半截话或超长的新标题不上网站，先重写一次
status: decided
owner: agent
decided_on: 2026-12-11
source: session:c34e91dd
verify_by: 2026-12-15
verify_how: 看 12-14 周一那轮 CTS 的 seo-meta-cycle-step4-applied 回执：applied 里每个新标题逐个读一遍是完整的话且不超过 60 字符；有 generated_title_incomplete 的，读那条标题确认不是误拦。样本只有一轮，照实写。
---
起因：2026-W50 一稿标题停在「China's Most Photographed」，事实核对只比事实、不看话说没说完；超长标题以前直接按 60 字符截断。
做法：title-completeness.ts 在事实核对之后加一道（只会多拦），被拦带理由重写一次，再不过转人工。搬到新版 ME 要带走这个纯函数和测试。

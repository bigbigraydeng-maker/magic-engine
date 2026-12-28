孔子学习候选区——未经子牙签字 + PM 合并的内容都只是候选，不是规则。

## 2026-10-29 · 标题周循环连续 4 周回执全绿，却一页都没上线，没有任何东西会为此喊人
- 层级：客户·CTS（单客户候选）
- 发生了什么：CTS 的 seo-meta-cycle 第 4 步回执 W41–W44 共 4 周全部 `completed`，但 `applied` 都是空的（共 8 条提案全被事实核对拦下）；最近一次真正上线是 W40（2026-09-28，1 页：beijing-to-xian-high-speed-train）。`seo_meta_log` 9-28 之后新增 0 行（共 65 行）。现有健康检查只管「有没有跑」，不管「跑了有没有产出」。
- 证据：生产库 `cron_run_logs`，`job_name='seo-meta-cycle-step4-applied'`，W40–W44 的 `summary.applied` / `summary.proposals[].skipReason`（2026-10-29 取数）；`seo_meta_log` `max(created_at)=2026-09-28 05:32:54+00`；`docs/ledger/2026-10-04-seo-cron-registry-health-watch.md`（只登记「是否按时跑」）。
- 建议的规则或检查：给周循环加「产出体检」：同一客户连续 ≥2 周 `proposals>0 且 applied=0`，开一张人工任务卡（说明被拦原因分布 + 直达链接），不要只留在回执里。
- 与现有手册关系：补充 playbook-seo-general.md 第 51 行「验收看最终文字不看回执全绿」——那条讲改动内容，本条讲「根本没改」；新增。

## 2026-10-29 · 同一页被同一条硬规则连拦 5 周，生成端从不吸取拒绝原因
- 层级：客户·CTS（单客户候选）
- 发生了什么：`best-time-to-visit-china` 在 W40–W44 连续 5 周被提案、5 周被拦（W40 判官分 0.51≥0.5；W41 起为硬规则：新文案「丢了 CTS」或「多出 CTS Tours」）。新标题每次都把品牌名从标题里去掉（如 "Best Time to Visit China: Season Guide"）。`tianmen-mountain-travel-guide`、`liziba-station-chongqing` 同样被「丢了 CTS / New Zealand」拦 2 周。同时每周 9 个候选名额里，`china-tours`（受保护页）W41–W44 共 4 周、`china-tours-from-new-zealand` W42–W44 共 3 周、`xian-city-wall-travel-guide`（不在任何可编辑数据文件）W42–W44 共 3 周原样回来占位，`keyword_data_unavailable` 的 3 个页面几乎每周重复。
- 证据：同上 `step4-applied` 的 `proposals[]` 与 `step3-prescribed` 的 `summary.failures[]`（W40–W44，2026-10-29 取数）；回执里 factCheckReason 原文「hard rule (no AI involved): new text drops fact(s) from the original — CTS」。
- 建议的规则或检查：①生成提示里把「品牌名/地区词必须保留在标题中」写成硬约束，并把上周同页的 factCheckReason 作为反例喂回；②确定性失败（受保护页、slug 不在数据文件）在选候选阶段就排除，别占名额；③同页同原因被拦 ≥3 周 → 冷却 4 周或转人工。
- 与现有手册关系：补充 playbook-seo-general.md 第十三节（事实核对只测矛盾）；新增「拒绝原因不回流」。

## 2026-10-29 · 已上线的标题改动 7 条全部超期未出效果判定，每日排名采样每天派 0 条
- 层级：客户·CTS（单客户候选）
- 发生了什么：`seo_meta_log` 里 pr_url 非空且未撤回的 7 行，`checked_at` 全为空且上线已超 14 天，`rank_samples` 均为空、`rank_verdict` 均为空。`seo-meta-rank-sampler` 10-23 至 10-27 连续 5 天每天 `completed`，但 `rows_dispatched=0`（`counts_are=dispatched_not_sampled`）。W44 第 1 步 `checked=0`，`legacy_ctr_check=off_rank_shadow_period`。结果：已上线改动没有任何一条得到「单页单词」判定，学不到东西。
- 证据：生产库 `seo_meta_log`（条件：`pr_url is not null and reverted_at is null`，2026-10-29 取数：live 7 / overdue 7 / with_samples 0 / with_verdict 0）；`cron_run_logs` `job_name='seo-meta-rank-sampler'` 10-23～10-27 五行；样例行 id `695c098c-5320-492c-8691-dbd88fc41a88`（9-28 上线，31 天仍无 outcome）。
- 建议的规则或检查：采样器 `rows_dispatched=0` 而库里存在「已上线且无样本」的行 → 视为失败而不是完成；加一条机器检查「上线满 14 天仍无 rank_verdict」报人工卡。
- 与现有手册关系：新增（手册第 9 篇讲怎么判，未讲判不出来时怎么喊）。

## 2026-11-03 · 只修了「被拦」那一层，零上线照旧：9 个候选名额里 8 个在生成前就注定失败
- 层级：客户·CTS（单客户候选）
- 发生了什么：PR 3368（10-28 合并）修好了「新文案丢了 CTS 就拦」这道硬规则。W45（11-02）回执里这个原因确实一次都没再出现，但这已是**连续第 5 周**（W41–W45）`applied=[]`、`seo_meta_log` 新增 0 行（最后一行仍是 2026-09-28）。W45 的 9 个候选里有 8 个在生成新文案之前就失败了，原因都能提前判出来：受保护页 3（china-tours、china-visa-guide-for-new-zealanders、china-visa-free-nz-2026）、数据文件里找不到这一页 2（xian-city-wall-travel-guide 已连续 4 周、visa-requirements）、没有关键词数据 2、搜索结果里排的是自家另一页 1。只有 1 页走到了生成，又被 AI 判官拦下（见下一条）。另外，PR 3368 当场试跑挑的是 3 个以前被拦过的页面，这 3 页 W45 一个都没进候选，所以「试跑通过」没法预测下一轮能不能上线。
- 证据：生产库 `cron_run_logs`，`job_name in ('seo-meta-cycle-step3-prescribed','seo-meta-cycle-step4-applied')`，W40–W45 的 `summary.failures[].reason` 与 `summary.applied`（2026-11-03 09:30 NZDT 取数）；`seo_meta_log` `max(created_at)=2026-09-28 05:32:54+00`、近 7 天新增 0；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3368；`docs/ledger/2026-10-29-cts-meta-cycle-generator-sees-original.md`（verify_by 2026-11-03，验收条件「至少 1 页上线」本轮未达成）；试跑证据 `docs/ledger/evidence/2026-10-29-cts-meta-cycle-generator-sees-original--trial.md`。
- 建议的规则或检查：①修「零产出」时，试跑要先把**下一轮真实的候选名单**演练一遍（第 2 步选候选 + 第 3 步闸门），把整条链路跑到底；只拿挑出来的历史页做试跑不算数。②能提前判出来的失败（受保护页、数据文件里找不到、连续 ≥2 周没有关键词数据）在选候选那一步就排除，名额补给下一个候选。③验收写「≥1 页上线并读回线上」，回执全绿不算。
- 与现有手册关系：印证 10-29 候选第 2 条的建议②，新数字：W45 有 8/9 名额浪费，xian-city-wall-travel-guide 连续 4 周占位；新增「试跑必须用下一轮真实候选」。

## 2026-11-03 · AI 判官只回一个分数、不说是哪句话有矛盾，被拦了谁都学不到东西
- 层级：通用·候选（所有用这个判官核事实的客户都受影响；目前只有 CTS 一个客户的证据）
- 发生了什么：W45 唯一走到生成的页面 `liziba-station-chongqing-guide`，被判官以 0.89 分拦下（门槛 0.5）。回执里的原因只有一句 `contradiction score 0.89 ≥ 0.5 threshold`，没写是哪个说法冲突。新描述里加了原文没有的「Kiwi travellers」「light rail」「photography tips」，判官提示词会把「原文没有的新事实」也算矛盾，这可能就是被拦的原因，但**没有证实**，因为判官没给理由。所以生成那一步没法拿拒绝原因去重写，人工也没法判断是判官判错了还是文案写错了。
- 证据：`src/lib/seo-meta/cycle/fact-check.ts:58-76`（`reason` 只拼了分数）；生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W45 `proposals[0].factCheckReason` 与 `newDesc`/`oldDesc`（2026-11-03 取数）。
- 建议的规则或检查：判官调用时多要一个字段，写明「冲突的是哪句、属于哪一类（数字 / 地点 / 范围收窄 / 新编事实）」，存进回执；生成那一步重试时把这句话带进去；人工卡也显示这句话。只有分数、没有理由的拦截，按「判官结果不完整」记录，不算「事实冲突」。
- 与现有手册关系：补充 playbook-seo-general.md 第 80–86 行（判官漏判范围收窄），这条讲判官拦对拦错都说不清；也补充 10-29 候选第 2 条「拒绝原因不回流」：硬规则的原因能回流，判官的原因现在根本拿不到。

## 2026-11-03 · 同一个景点有 3 个页面，轮流占名额又互相拦：李子坝 W41–W45 占了 7 次名额，0 次上线
- 层级：客户·CTS（单客户候选）
- 发生了什么：李子坝在官网至少有 3 个 slug：`liziba-station-chongqing`、`liziba-station-chongqing-guide`、`liziba-monorail-chongqing-guide`。W41–W45 它们共进了 7 次候选，原因依次是：关键词 90 天内已被别的页用过（W41）、搜索结果里排的是自家另一页（W42、W44）、没有关键词数据（W43、W44、W45）、判官拦（W45），一次都没上线。重庆还有一组同类情况：`how-many-days-in-chongqing` 想冲的词，搜索结果里排的是 `chongqing-chengdu-itinerary-10-days`（W45）。说明问题不在标题写得好不好，而是**同一个话题有好几个页面在抢同一个词**，改标题解决不了。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step3-prescribed'`，W40–W45 按 `failures[].reason` 分组的 slug 清单，加上 W45 `step4-applied` 的 proposals（2026-11-03 取数）。
- 建议的规则或检查：选候选时按「话题 / 目标词」去重，同一话题一周只出 1 个候选；同一话题 ≥2 个页面、连续 ≥2 周出现「自家另一页在排」或「关键词已被别页用过」，就别再出改标题方案，改出一张「合并页面并永久跳转」的建议卡。按 SOP §2.2c，非保护页、有抢词证据的合并是档 2，要先查旧页有没有重要外部链接。
- 与现有手册关系：补充 playbook-seo-general.md 第 147 行（词级抢词要按词查），这条讲抢词在周循环里会反复浪费名额；新增。

## 2026-11-03 · 修正 10-29 第 3 条：排名采样每天派 0 条是按设计运行，真正的缺口是没有新改动上线
- 层级：客户·CTS（单客户候选）
- 发生了什么：10-29 第 3 条建议「采样器派 0 条就算失败」。同一天的台账卡查实：判定程序只判「上线时记了改前名次」的改动，9-27/28 那 7 条是在这个功能上线前改的，按设计不判；10 月起又一条新改动都没上线，所以每天派 0 条。本周 10-26 到 11-01 采样器仍是 7 天 `rows_dispatched=0`，`seo_meta_log` 那 7 条已上线改动仍然全部没有判定。PR 3374 已经补了今日待办提醒（上线超过 35 天没判定，或上线时没记改前名次）。
- 证据：`docs/ledger/2026-10-29-seo-rank-verdict-gap-alert.md`；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3374；生产库 `cron_run_logs` `job_name='seo-meta-rank-sampler'` 10-26～11-01 七行，`seo_meta_log` live 7 / 未判定 7 / 近 7 天新判定 0（2026-11-03 取数）。
- 建议的规则或检查：把 10-29 第 3 条的检查改成「新上线的改动没有记改前名次 → 报人工」，「派 0 条」本身不算失败。判不出效果的根因跟本周第 1 条是同一个：没有新改动上线。
- 与现有手册关系：修正本候选区 10-29 第 3 条（升正文时以本条为准）。

## 2026-11-10 · 硬规则把「同一组天数换了写法」当成丢事实 + 编事实，拦下了一条其实没改事实的文案
- 层级：客户·CTS（单客户候选；这段规则代码是所有客户共用的）
- 发生了什么：W46（11-09）`how-many-days-in-chongqing` 走到了生成，被硬规则拦下，原因原文是「drops fact(s) from the original — NZ, 2 days, 5 days; also introduces fact(s) not in the original — 2, 7」。原文：标题「3, 5 or 7 Days」，描述「2 days, 5 days, or longer … by CTS Tours NZ」；新文：标题「2, 3, 5 or 7」，描述「covering 2, 3, 5 and 7-day itineraries」。2、3、5、7 这几个天数新旧都有，只是写法从「2 days」变成「2, 3, 5 and 7-day」；「7」原标题里就有，却被判成「新编的」。另外「NZ」来自原文署名「CTS Tours NZ」，就算把「CTS Tours NZ」整个加进品牌忽略词，「NZ」照样被当成地名事实拦（本地复现，见证据）。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W46 `summary.proposals[1]` 的 `factCheckReason` / `oldTitle` / `oldDesc` / `newTitle` / `newDesc`（2026-11-10 取数）；`src/lib/seo-meta/cycle/hard-fact-check.ts:283-322`（`checkHardFactsPreserved`，把「数量」和「裸数字」分两套抽取、分别比对）；本地复现：用这四段原文直接调 `checkHardFactsPreserved`，`ignoreTerms` 为 `[]`、`['CTS Tours','CTS']`、`['CTS Tours NZ','CTS Tours','CTS']` 三种情况都返回同一条拦截原因（2026-11-10，`npx tsx` 一次性脚本，未进仓库）。
- 建议的规则或检查：①比对数字前先把「2 days」「2-day」「2, 3, 5 and 7-day」里的数字统一抽出来再比，只在「某个数字新旧两边都找不到」时才算丢 / 新编；②品牌署名（含「CTS Tours NZ」这种带地区后缀的写法）整体从事实抽取里剔除，别再单独抽出「NZ」；③给这条用例加一个回归测试（上面四段原文应判通过）。硬规则仍按「宁可多拦」设计，但被拦的原因要是真事实。
- 与现有手册关系：补充 playbook-seo-general.md 第十三节（事实核对）；与本候选区 10-29 第 2 条（丢 CTS 被拦，PR 3368 已修）同一类问题的新变体：修了「CTS」，没修「NZ」和数字写法。

## 2026-11-10 · 新标题被硬截在第 60 个字符，截在单词中间（「…Famous Train Stat」）
- 层级：通用·候选（共用代码，任何客户都会遇到；目前只有 CTS 一个客户的实例）
- 发生了什么：W46 `liziba-station-chongqing-guide` 的新标题是「Liziba Station Chongqing: Guide to China's Famous Train Stat」，正好 60 个字符，最后一个词「Station」被切成「Stat」。这次它被判官拦下所以没上线；如果判官放行，这个半截标题会直接改到客户网站上。代码里生成后一律 `.slice(0, 60)`，不看是不是切在单词中间，后面的事实核对和判官也不检查标题完不完整。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W46 `summary.proposals[0].newTitle`（2026-11-10 取数）；`src/lib/seo-meta/cycle/runner.ts:385`、`:397`、`:458`（`title.slice(0, AI_META_MAX_TITLE)`，`AI_META_MAX_TITLE = 60`）；同样写法在 `src/lib/seo-meta/cycle/ai-meta.ts:95` 和 `src/lib/seo-meta/cts-meta-pr.ts:351`。
- 建议的规则或检查：超长时退回到最后一个完整单词（必要时去掉末尾标点），或者超长就让模型重写一次；加一条机器检查「新标题最后一个词不在原文 / 关键词 / 词典里 → 判截断，不上线」。
- 与现有手册关系：新增（手册讲了标题长度上限，没讲超长怎么处理）。

## 2026-11-10 · 判官连续第 2 周只给分数就拦李子坝，这周的新描述几乎是原文改写
- 层级：客户·CTS（单客户候选）
- 发生了什么：`liziba-station-chongqing-guide` W45 被判官以 0.89 拦，W46 又以 0.70 拦，两次原因都只有「contradiction score ≥ 0.5 threshold」。W46 的新描述是「China's most photographed railway station … how to visit, and capture the best shots」，原文是「the most photographed railway station in China — and possibly the world … how to visit, and how to get the best shot」，看不出事实冲突；可能的嫌疑是标题被截成「Train Stat」（见上一条）或「Famous」，但判官没给理由，**没法证实**。李子坝这组页面至此 W41–W46 共进候选 9 次、上线 0 次。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W45、W46 的 `proposals[]` 里该 slug 的 `factCheckReason` / `oldDesc` / `newDesc` / `newTitle`（2026-11-10 取数）；W46 `step3-prescribed` 里 `liziba-monorail-chongqing-guide` 仍是 `keyword_data_unavailable`。
- 建议的规则或检查：同本候选区 11-03 第 5 条（判官必须写明冲突的是哪句）；加一条：同页连续 2 周只因「判官分数」被拦、且没有理由 → 直接转人工看一眼，不要第 3 周再自动提同一页。
- 与现有手册关系：印证本候选区 11-03 第 5 条（新数字：第 2 周、0.70、改写度很高），并印证 11-03 第 6 条（李子坝占名额从 7 次到 9 次）。

## 2026-11-10 · 修复的验收日已过 7 天，「一页没上线」的台账卡还停在 decided，周循环已连续 6 周零上线
- 层级：客户·CTS（单客户候选）
- 发生了什么：W46（11-09）`applied=[]`、`logged_rows=0`，这是 W41–W46 连续第 6 周零上线；`seo_meta_log` 仍是 65 行，最后一行 2026-09-28，近 7 天新增 0。W46 9 个候选里 7 个在生成前就失败（受保护页 3、数据文件里找不到 2 —— `xian-city-wall-travel-guide` 已连续 5 周、`visa-requirements` 连续 2 周、没有关键词数据 1、没有本页专属关键词 1），走到生成的 2 个分别被判官和硬规则拦下（见前两条）。台账卡 `2026-10-29-cts-meta-cycle-generator-sees-original` 的验收是「至少 1 页上线」、`verify_by: 2026-11-03`，W45、W46 两轮都没达成，卡片状态却仍是 `decided`，没有改成 `failed`，今日待办读台账时看不出这件事失败了。排名采样器本周 7 天仍是每天派 0 条，7 条已上线改动仍全部没有判定（原因同 11-03 第 7 条）。
- 证据：生产库 `cron_run_logs` `job_name like 'seo-meta-cycle-step%'`，W45、W46 共 12 行；`seo_meta_log` 总数 / `max(created_at)` / 近 7 天新增；`cron_run_logs` `job_name='seo-meta-rank-sampler'` 近 7 天 7 行、`rows_dispatched` 全为 0（2026-11-10 取数）；`docs/ledger/2026-10-29-cts-meta-cycle-generator-sees-original.md`（`status: decided`，`verify_by: 2026-11-03`）。
- 建议的规则或检查：①台账卡过了 `verify_by` 还没达成验收，巡检要自动把它标成「到期未验证」并进今日待办，不能一直停在 decided；②印证 10-29 第 1 条的「产出体检」：连续 ≥2 周 `proposals>0 且 applied=0` 就开人工卡——这条到今天还没有任何机制在做。
- 与现有手册关系：印证本候选区 10-29 第 1 条、11-03 第 1 条（新数字：第 6 周、W46 7/9 名额生成前失败、xian-city-wall 第 5 周）；新增「过期台账卡不会自己变 failed」。

## 2026-11-17 · 自动化平台额度用完，SEO 这条线整条停了却一张回执都没有：W47 周循环没跑、谷歌搜索数据每天拉取和排名采样 11-14 后全停
- 层级：通用·候选（共用的调度方式，所有客户的 SEO 任务都受影响；目前证据来自 CTS 一个客户的运行记录）
- 发生了什么：Inngest 免费额度 2026-11-15 14:20（新西兰）用满（见台账卡）。之后 SEO 相关的 Inngest 定时任务全部没有新运行记录：`gsc-page-daily` / `gsc-page-daily-pull` 最后一次 11-14 18:30 UTC，`gsc-query-page-daily` / `-pull` 最后一次 11-14 19:00 UTC，`seo-meta-rank-sampler` 最后一次 11-14 20:20 UTC（之前每天一次）；标题周循环 6 步上一轮是 W46（11-09 05:30 UTC），本该 11-16 05:30 UTC 跑的 W47 一行都没有。同期全库还有 54 个任务在 11-16 之后照常写记录（`seo-patrol-daily`、`keyword-snapshots-weekly`、`seo-weekly-list`、`weekly-seo-report` 不走 Inngest，照常跑），所以不是整个系统停了，是挂在 Inngest 上的那一半停了。PR 3883 的应急改道只救了「电话进 CRM」和「新线索进表格」，SEO 任务不在里面；台账卡写额度预计 12-01 恢复（未核实），这意味着 W47、W48 两轮周循环和约 16 天的谷歌搜索每日数据会缺。之前几条候选讲的是「跑了、回执全绿、没产出」；这次是「根本没跑、连回执都没有」，靠读回执做的产出体检照样发现不了。
- 证据：生产库 `cron_run_logs`，按 `job_name` 取近 10 天 `max(started_at)`（2026-11-17 取数）；全库「近 10 天至少 5 次、最后一次早于 11-15 06:00 UTC」的任务 20 个，「11-16 之后有记录」的 54 个；`docs/ledger/2026-11-16-inngest-quota-relief-direct-fallback.md`（「其余 Inngest 任务这两周仍停着」）；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3883（改道范围只有 telephony / lead-sheet；PR 正文另记 `gsc-page-daily.test.ts` 在干净主干 df3a00e5c 上有 2 条测试失败，本任务没有复跑）。
- 建议的规则或检查：①产出体检除了看「回执里有没有产出」，还要看「该来的回执来没来」：按登记表的调度时间，每天核一次「上次运行时间 + 1 个周期 + 宽限」，超时就进今日待办，写明停的是哪条、影响哪个客户；②额度恢复那天（12-01 前后）要核谷歌搜索每日数据有没有补上 11-15 起的空档。谷歌搜索后台能查到过去 16 个月的数据，按理能补，但现在的拉取任务支不支持按日期补拉，没核实；③以后再做「额度不够先改道」，SEO 每天的数据拉取应该排进改道清单，排在周循环前面（周循环晚一周没事，数据断了以后算前后对比就缺基准）。
- 与现有手册关系：新增。补充本候选区 10-29 第 1 条：那条只管「跑了没产出」，这条讲「没跑」也要能发现。

## 2026-11-24 · 每周 SEO 待办清单连发 7 周、共 24 张卡，0 张有人做，16 张到期被系统自动作废
- 层级：客户·CTS（单客户候选；清单程序是所有客户共用的）
- 发生了什么：`seo-weekly-list` 每周一都是 `completed`（本周 11-23 新增 3 张）。但它从 10-05 起生成的 24 张 SEO 卡（`execution_items`，`steps_json.loop='seo_goal_v1'`）里，没有一张变成进行中或完成：16 张 3 周后被自动标 `skipped`，原因全是 `expired_no_action`；剩下 8 张（11-16 的 5 张、11-23 的 3 张）还在 `pending`，照这个规律也会到期作废。10-08 台账卡 11-17 复查时已经写了「没人领，按判据该由 PM 指定负责人」，到今天还没有指定。同时，清单点名的页面和标题周循环反复卡住的页面是同一批：`xian-city-wall-travel-guide`、`faq/visa-requirements`、李子坝 3 个 slug、`how-many-days-in-chongqing`，两条自动化盯着同一批页面，两边都没落地。另外本周 3 张卡标题都是「加强页面：点击率偏低」，但卡里自己的诊断写的都是 `cause: siblings`（同主题有别的自家页面在分食曝光，例如 `how-many-days-in-chongqing` 的兄弟页 `chongqing-chengdu-itinerary-10-days` 有 511 次曝光）。诊断是抢词，给的动作却是改这一页。
- 证据：生产库 `execution_items`，条件 `steps_json->>'loop'='seo_goal_v1'`，按创建周 × 状态分组：10-05 skipped 5、10-12 skipped 3、10-26 skipped 5、11-02 skipped 3、11-16 pending 5、11-23 pending 3；`skip_reason` 16/16 为 `expired_no_action`；样例卡 id `c5532cf9-4df7-49c9-83fc-4dd6b7a16d2d` 的 `ctr_diagnosis.cause='siblings'`（2026-11-24 取数）；`cron_run_logs` `job_name='seo-weekly-list'` 11-23 `inserted=3`；`docs/ledger/2026-10-08-seo-automation-health-audit.md`（`last_checked: 2026-11-17` 的 check_note）。
- 建议的规则或检查：①清单卡连续 ≥2 批全部 `expired_no_action`，就别再只是作废，在今日待办里升一条「这条清单没人领」给 PM，写明作废了几张、涉及哪些页；②诊断是 `siblings` 时，卡的动作应改成「先处理同主题抢词（合并 / 规范网址 / 岔开定位）」，不要再叫「加强页面」；③同一页同时出现在周循环候选和周清单里，两边要互相知道，别各发各的。
- 与现有手册关系：印证 playbook-seo-general.md 第 116 行（先查自家页抢词，再改标题），新数字：本周 3/3 张卡诊断是抢词、动作却是改这一页；印证本候选区 10-29 第 1 条（回执全绿零产出），这次是另一条自动化（周清单），7 周 0 产出；新增「卡到期自动作废，没人知道」。

## 2026-11-24 · 周循环停了第 2 轮，谷歌搜索每日数据缺口到 10 天；恢复时还会多一个新的拦截原因
- 层级：客户·CTS（单客户候选）
- 发生了什么：接本候选区 11-17 最后一条。标题周循环 6 步本周仍没有任何记录（最后一次还是 W46，11-09 05:30 UTC），W47、W48 两轮都没跑；`gsc-page-daily`、`gsc-query-page-daily`（含 `-pull`）和 `seo-meta-rank-sampler` 最后一次仍是 11-14，近 7 天 0 次。不走 Inngest 的 `seo-patrol-daily`（7 次）、`keyword-snapshots-weekly`、`seo-weekly-list` 照常跑。`seo_meta_log` 仍是 65 行，最后一行 2026-09-28，近 7 天新增 0、判定 0。新情况：PR 3915（11-23 合并）修好了 DataForSEO 搜索结果网址变谷歌跳转链接的问题，但只能还原到网站这一级、还原不出具体哪一页，PR 自己写明周循环的「是不是这一页在排名」判断会因此偏保守，会判成 `other_own_page`。周循环本来就常因「搜索结果里排的是自家另一页」被拦（11-03 第 1、6 条），恢复后这个原因可能变多，而且是误判。
- 证据：生产库 `cron_run_logs`，`job_name like 'seo%' or like 'gsc%'` 的 `max(started_at)` 与近 7 天次数（2026-11-24 取数）；`seo_meta_log` 总数 / `max(created_at)` / 近 7 天新增与 `checked_at`；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3915（「已知限制」一段）；`docs/ledger/2026-11-23-dataforseo-serp-real-domain-and-city-code.md`（verify_by 2026-12-01）。
- 建议的规则或检查：①周循环恢复前，先让 `rank-check` 在只能还原到网站一级时返回「看不出是哪一页」，不要直接判 `other_own_page` 去拦；②恢复后第一轮，单独数一次 `other_own_page` 拦了几页，和 W40–W46 的平均比，明显变多就是这个原因；③11-17 那条的①（该来的回执没来要报警）到今天仍没有机制在做，这是第 2 周。
- 与现有手册关系：印证本候选区 11-17 最后一条（新数字：第 2 轮周循环没跑，数据缺口从约 3 天到 10 天）；补充 playbook-seo-general.md 第六节（跳转链接只能还原到网站一级），新增「这个限制会让周循环多拦页」。

## 2026-12-01 · 周循环恢复第一轮照旧一页没上线：能跑到的 7 轮全部零上线，9 个名额里 7 个在生成前就失败
- 层级：客户·CTS（单客户候选）
- 发生了什么：W49（11-30）是 W47、W48 停跑后的第一轮，6 步回执全部 `completed`，`applied=[]`、`logged_rows=0`、`auto_applied=0`；W41–W46 加 W49 共 7 轮零上线，`seo_meta_log` 仍是 65 行，最后一行 2026-09-28。9 个候选里 7 个在生成前失败：受保护页 1（`china-visa-guide-for-new-zealanders`）、数据文件里找不到 2（`xian-city-wall-travel-guide`、`visa-requirements`，前几轮就在）、没有关键词数据 2、没有本页专属关键词 2。过闸的 2 个：`liziba-station-chongqing-guide` 第 3 次只凭判官分数被拦（W45 0.89、W46 0.70、W49 0.69，仍没有理由）；另一个见下一条。台账卡 `2026-10-29-cts-meta-cycle-generator-sees-original`（验收「至少 1 页上线」，`verify_by` 11-03）过期 4 周仍是 `decided`。
- 证据：生产库 `cron_run_logs` `job_name like 'seo-meta-cycle-step%'`、`started_at` 2026-11-30，`step3-prescribed` 的 `summary.failures[]` 与 `step4-applied` 的 `summary.proposals[]`；`seo_meta_log` 总数 / `max(created_at)`（2026-12-01 取数）；`docs/ledger/2026-10-29-cts-meta-cycle-generator-sees-original.md`。
- 建议的规则或检查：同本候选区 10-29 第 1、2 条与 11-10 第 3、4 条（零产出报人工、注定失败的页不占名额、同页只凭分数连拦就转人工）。这些建议本轮回执里仍看不到生效。
- 与现有手册关系：印证本候选区 10-29 第 1、2 条、11-03 第 1 条、11-10 第 3、4 条（新数字：第 7 轮零上线、W49 7/9、判官第 3 次、台账卡过期 4 周）。

## 2026-12-01 · 「这一页能不能改」的前置检查比真正改的那一步松：花完关键词和搜索结果查询才发现改不进去
- 层级：通用·候选（共用代码；目前只有 CTS 一个页面的实例）
- 发生了什么：W49 `terracotta-warriors-history` 过了第 3 步全部闸门（本轮过闸的 2 页之一，月搜 140，另一页是 20），到第 4 步预演时返回 `slug_not_in_file`，新旧标题描述全空，事实核对「没检查，预演先失败」。代码里前置检查 `canEditSlug` 只看「某个数据文件里有没有这个 slug」；真正替换时还要在 slug 附近找到可改的标题和描述字段。该页源文件里具体缺什么，本次没核实。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W49 `summary.proposals[1]`（2026-12-01 取数）；`src/lib/seo-meta/cycle/apply-adapter.ts:170-188`；`src/lib/seo-meta/cts-meta-pr.ts` 的 `buildSlugIndex` 与 `replaceMetaForSlug`。
- 建议的规则或检查：前置检查改成「拿占位标题描述试替换一次」（同一个 `replaceMetaForSlug`），失败就在花钱之前跳过并写明缺哪个字段；加回归测试「slug 在文件里但没有可改字段 → 前置检查返回不可改」。
- 与现有手册关系：新增。补充本候选区 11-03 第 1 条（能提前判出来的失败要在选候选时排除）。

## 2026-12-01 · 搜索结果跳转链接修复在生产见效；11-24 预计的「误拦变多」恢复首轮没有出现
- 层级：通用·候选（共用的搜索结果读取代码；周循环部分只有 CTS 一轮数据）
- 发生了什么：行业 AI 可见度的谷歌搜索快照每周 78 行，修复前 11-02 / 11-09 / 11-16 三周含跳转链接的行是 35 / 35 / 37，城市名报错每周 37 行；修复后 11-23、11-30 两周两项都是 0。本候选区 11-24 第 2 条预计周循环恢复后「排名的是自家另一页」拦截会变多，W49 实际 0 页因此被拦。样本只有一轮、过闸 2 页，不能说「排名归属判断没受影响」：只能还原到网站一级的限制仍在 PR 里写着，本次没有单独核实它在周循环里怎么表现。
- 证据：生产库 `industry_ai_visibility_snapshots`，`platform='google_serp'`、`week_of>='2026-11-01'`，按周数 `serp_organic_top10` 含 `/goto?url=` 的行与 `error_message ilike '%location_name%'` 的行；`cron_run_logs` W49 `step3-prescribed` 的 `failures[].reason`（2026-12-01 取数）；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3915；`docs/ledger/2026-11-23-dataforseo-serp-real-domain-and-city-code.md`。
- 建议的规则或检查：每周对搜索结果快照做一次机器检查：含谷歌跳转链接的行数 >0 或同一种接口报错占比突然上升 → 报开发待办（这次格式变了三周以上没人被通知，是 11-23 做别的事时才发现的）。继续观察 2 到 3 轮周循环再决定 11-24 第 2 条的建议要不要保留。
- 与现有手册关系：印证 playbook-seo-general.md 第六节（跳转链接 / 城市编号，新数字：修复前后对比）；部分修正本候选区 11-24 第 2 条（预计的现象首轮未出现，尚不能撤销）。

## 2026-12-01 · 一部分客户的谷歌搜索数据停拉以后，每天的回执只写「客户 1 家」，看不出停了谁、停在哪天
- 层级：通用·候选（共用的拉取名单；涉及多个客户的同一次变更）
- 发生了什么：2026-11-24 04:01 UTC，非 CTS 的 6 条 GSC 连接记录在同一时刻变成 `not_connected`（7 分钟后提交了「外部数据默认只拉 CTS」的改动，PR 3928，11-26 合并）。`gsc-page-daily`、`gsc-query-page-daily` 派单客户数从 11-14 的 6 变成 11-24 起的 1，回执里没有跳过数或原因；窗口内原本有数据的 4 个非 CTS 客户，两张日表最后一天停在 11-11。关键词周快照的回执有 `skipped_by_allowlist=9`；Oztop 最后一份是 11-23，11-30 早上的 SEO 周报仍列出它的首页词数（当时快照还在 8 天宽限内，没标过期；按代码下一期应标过期，未实测）。同期 CTS 的缺口已补齐：两张日表 11-08 到 11-28 逐天都有（回答 11-17 第②点）。本次没有查这次停拉的授权记录，只记现象。
- 证据：生产库 `client_connectors`（`anchor='gsc'`，看 `status` / `updated_at`）；`cron_run_logs` 两个任务 11-09 起的 `summary.clients`；`gsc_page_daily`、`gsc_query_page_daily` 按客户取 `day>='2026-11-08'`；`keyword_snapshots` 按客户取 `max(snapshot_date)`；`keyword-snapshots-weekly` 与 `weekly-seo-report` 最新回执（2026-12-01 取数）；PR https://github.com/bigbigraydeng-maker/magic-engine/pull/3928；`src/lib/gsc/connected-clients.ts`；`src/lib/weekly-report/build.ts` 的 `SEO_STALE_AFTER_DAYS`。
- 建议的规则或检查：①派单回执除了「派了几家」还写「跳过几家、原因」（停用名单 / 连接断开）；②判任何非 CTS 客户的 SEO 效果前先查数据最后一天，停拉期间一律记「没测成」，不记「没变化」；③恢复拉取时核一次缺口有没有补回（现有补拉按代码覆盖 16 个月，停拉客户上未实测）。
- 与现有手册关系：补充本候选区 11-17（停跑要能被发现）；印证 playbook-seo-general.md 第十四节的三态分写（没测成 ≠ 没变化）。

## 2026-12-01 · 没人做的清单卡现在反过来堵住新清单：本周一张新卡都没出
- 层级：客户·CTS（单客户候选；名额上限是共用清单程序的）
- 发生了什么：11-30 `seo-weekly-list` 回执 `completed`，`inserted=0`、`withheld=wip_cap`、`open_before=8`、`verify_pending=8`、`verified_pass=0`。这 8 张就是 11-16 的 5 张和 11-23 的 3 张，全部仍是 `pending`。此前 24 张里已有 16 张到期作废。
- 证据：生产库 `cron_run_logs` `job_name='seo-weekly-list'` 2026-11-30 `summary.per_client[]`；`execution_items` `steps_json->>'loop'='seo_goal_v1'` 按创建周与状态分组（2026-12-01 取数）。
- 建议的规则或检查：因名额满而不出新卡时，回执和今日待办要带上「占名额的卡有几张、最老几天、负责人是谁（没有就写没有）」；连续 ≥2 周 `inserted=0 且 withheld=wip_cap` → 升给 PM。
- 与现有手册关系：印证本候选区 11-24 第 1 条（新数字：本周 0 新增、8 张占满名额）。

## 2026-12-08 · 周循环第 8 轮零上线：这周过闸 3 页（比上周多 1 页），3 页全在最后一步被拦；兵马俑页连续第 2 周占名额后才发现改不进去
- 层级：客户·CTS（单客户候选）
- 发生了什么：W50（12-07）6 步回执全部 `completed`，`applied=[]`、`logged_rows=0`、`auto_applied=0`、`manual_routed=2`；W41–W46、W49、W50 共 8 轮零上线，`seo_meta_log` 仍是 65 行，最后一行 2026-09-28，近 7 天新增 0、判定 0，排名采样 7 天每天派 0 条。第 3 步看了 6 个候选就停（每轮上限 3 页过闸即停，另 3 个没看），3 个在生成前失败：受保护页 `china-visa-guide-for-new-zealanders`（连续第 2 周）、`liziba-monorail-chongqing-guide` 无关键词数据（连续第 2 周）、`visa-requirements` 数据文件里找不到（第 3 周以上）。过闸的 3 页：`terracotta-warriors-history` 第 4 步又是 `slug_not_in_file`（12-01 第 2 条说的同一页同一原因，前置检查仍没改）；`liziba-station-chongqing-guide` 被判官拦，见下一条；`forbidden-city-travel-guide`（月搜 1900，是这几轮过闸页里搜索量最大的）判官打 0.74 拦下，新描述保留了原文全部数字（980 栋、72 公顷、24 位皇帝），只删掉了「visa-free entry, NZD pricing」，判官仍不给理由，看不出是真矛盾还是误判。
- 证据：生产库 `cron_run_logs` `job_name like 'seo-meta-cycle-step%'`、`started_at` 2026-12-07，`step3-prescribed` 的 `summary.failures[]` / `summary.passed`，`step4-applied` 的 `summary.proposals[]`（`skipReason`、`factCheckReason`、`oldDesc`/`newDesc`）；`seo-meta-rank-sampler` 11-29 至 12-06 回执；`seo_meta_log` 总数 / `max(created_at)`（2026-12-08 取数）；`src/lib/seo-meta/cycle/runner.ts:287`（过闸满额即停）。
- 建议的规则或检查：同本候选区 12-01 第 2 条（前置检查先试替换一次，失败在花钱前跳过）与 11-03 第 2 条（判官拦截必须带出是哪一句、哪个事实）；本轮仍未生效。另：同一 slug 连续 2 周因同一个「改不进去」原因失败，下一轮自动排除并开一张开发待办，别再占名额。
- 与现有手册关系：印证本候选区 10-29 第 1 条、11-03 第 1、2 条、12-01 第 1、2 条（新数字：第 8 轮零上线、过闸 3/3 全拦、兵马俑页第 2 周同因失败、故宫页 1900 月搜首次过闸即被无理由拦）。

## 2026-12-08 · 生成器把原文的「可能」改成了「就是」：李子坝第 4 次被拦，这次判官拦得对
- 层级：客户·CTS（单客户候选；生成和核对的代码是共用的）
- 发生了什么：W50 `liziba-station-chongqing-guide` 原描述是「the most photographed railway station in China — and possibly the world」，新描述写成「the world's most photographed railway station」，把原文的留余地说法（possibly）改成了确定的说法。判官给 0.92（W45 0.89、W46 0.70、W49 0.69、W50 0.92，第 4 次拦这一页）。这一次能从文字上直接看出矛盾在哪，属于拦得对；但现有的硬规则核对里没有任何检查留余地词的逻辑，全靠判官打分兜底，打分又不说原因，所以生成端从来学不到「不许去掉 possibly」。
- 证据：生产库 `cron_run_logs` `job_name='seo-meta-cycle-step4-applied'`，W50 `summary.proposals[0]` 的 `oldDesc` / `newDesc` / `factCheckReason`（2026-12-08 取数）；`src/lib/seo-meta/cycle/hard-fact-check.ts`、`ai-meta.ts` 里搜 possibly / perhaps / arguably 零命中。
- 建议的规则或检查：做成机器检查——原文含留余地词（possibly、perhaps、arguably、one of the、may、might、可能、之一）而新文案没有、且新文案出现最高级（most、best、largest、world's）时，硬规则直接判「夸大」并写明是哪个词，不进判官；同时把这条写进生成提示：「原文留余地的说法必须保留」。回归测试用这一对真实原文和新文案。
- 与现有手册关系：新增。补充本候选区 11-03 第 2 条（判官不说理由：这次给出一个能做成硬规则、不靠判官的具体类型）。

## 2026-12-08 · 每周 SEO 待办给 CTS 派了「写日本团文章」，可 CTS 没有日本团
- 层级：客户·CTS（单客户候选；出卡程序是共用的）
- 发生了什么：12-07 `seo-weekly-list` 新出 5 张卡，其中一张是「写新文章：japan tours from nz（第30名，月搜170）」。PM 2026-12-07 已确认 CTS 只卖中国团、没有日本团。CTS 的关键词周快照里目前有 10 个日本相关词（japan tours、tour japan、tours japan、japan tours from nz、japan holiday package、japanese cherry blossom 等），其中 4 个是 11-30 才第一次出现的新词，所以以后每周都可能再派日本卡。同批另一张「写新文章：chinese visa（第24名）」：卡里写着「站内标题含全部词的页面 0 个」，但 GSC 显示 11-08 起这个词已有 3 个自家页面在出现：`/faq/visa-requirements` 展示 68、平均第 8.6 名，`/china-visa-guide-for-new-zealanders`（受保护页）展示 38、第 8.1 名，`/blog/china-visa-free-nz-2026` 展示 1。只做文字匹配，china 和 chinese 对不上；照卡再写一篇会让第 4 个自家页面抢同一个词。
- 证据：生产库 `execution_items`，`steps_json->>'loop'='seo_goal_v1'`、`created_at` 2026-12-07（id `9e7e09db-604a-4869-930d-09f2674a01a1`、`6ce6cbd0-3647-4d6b-ad79-62bc9075e9aa`）；`keyword_snapshots` CTS `keyword ilike '%japan%'` 按词取 `min/max(snapshot_date)`；`gsc_query_page_daily` CTS `query='chinese visa'`、`day>='2026-11-08'` 按 `page_url` 汇总（2026-12-08 取数）；PM 结论记在开发侧记忆 `project-cts-no-japan-tour-2026-12-07`。
- 建议的规则或检查：①客户的关键词名单进周快照前，要对照这个客户实际在卖的产品（CTS 读团目录里在卖的目的地，且要先修正团目录里那条日本团），不在卖的目的地的词不进名单、不出卡；②「写新文章」卡出卡前，除了文字全匹配，还要查这个词在 GSC 里实际给哪一页带来展示，有就改成「优化这一页」或不出卡；③已经出的日本卡由开发侧作废，并写明原因。
- 与现有手册关系：新增。与 PM 2026-12-07 的结论（CTS 没有日本团）冲突，已按任务规则另发卡片。

## 2026-12-08 · 待办名额是靠「到期作废」腾出来的，不是靠有人做完：29 张卡 0 张做完
- 层级：客户·CTS（单客户候选；名额上限是共用清单程序的）
- 发生了什么：12-07 `seo-weekly-list` 回执 `expired=5`、`inserted=5`：11-16 那批 5 张到期作废，空出的名额立刻被 5 张新卡填上（上周因名额满 0 新增）。到今天这条线一共出过 29 张卡：21 张到期作废、8 张仍是 `pending`、0 张做完。这种进出相抵会让回执看起来「这周又出了 5 张」，掩盖没有人在做的事实。
- 证据：生产库 `cron_run_logs` `job_name='seo-weekly-list'` 2026-11-30 与 2026-12-07 的 `summary`；`execution_items` `steps_json->>'loop'='seo_goal_v1'` 按创建周与状态分组（2026-12-08 取数）。
- 建议的规则或检查：回执里加「这周新增几张 / 这周作废几张 / 累计做完几张」；作废数 ≥ 新增数且累计做完 = 0 时，不再自动出新卡，改成一条给 PM 的话：这条线要不要继续、由谁来做。
- 与现有手册关系：印证本候选区 11-24 第 1 条、12-01 最后一条（新数字：29 张 0 完成；名额靠作废腾出）。

## 2026-12-15 · 第一次自动改标题上线了，新描述删掉了这一页排得最好的那批问题的答案，事实核对全部放行
- 层级：客户·CTS（单客户候选；核对代码是所有客户共用的）
- 发生了什么：W51（12-14）`terracotta-warriors-history` 自动合并上线（chinatravel PR 331，12-15 读线上页面确认是新标题和新描述）。原描述写着「1974 年农民打井时发现、至今仍在挖掘……以及怎么去看」，新描述改成「1974 年出土……来规划行程」，删掉了「农民打井」和「仍在挖掘」。同一页 11-15 至 12-12 的谷歌搜索词里，含 excavat 的有 9 个词、89 次曝光、平均第 7.4 名（好于全部可见词的平均第 8.8 名）；含 found / find / discover 的有 49 个词、159 次曝光、第 9.3 名（两组可能有重叠，不能相加）。硬规则第一稿拦了多出的「NZ」，重写稿以 0.16 分通过：现有核对只看矛盾、数字、专名、币种和条件词，看不出「删掉了人正在搜的内容」。对排名有没有影响现在还不知道。
- 证据：生产库 `seo_meta_log` id `de57829f-d382-47ce-a3c1-72a7344c168c`（`old_desc` / `new_desc`）；`gsc_query_page_daily`，该页、`day` 2026-11-15～12-12 按词汇总；`cron_run_logs` `job_name='seo-meta-cycle-step4-applied'` W51 `proposals[1].attempts`（2026-12-15 取数）；https://github.com/bigbigraydeng-maker/chinatravel/pull/331
- 建议的规则或检查：上线前取这一页曝光最高的一批搜索词，原标题加描述里回答得到、新文案回答不到的（本例 still being excavated、how were they found），判「丢了搜索内容」，带着词重写一次。做成机器检查时先拿历史提案跑一遍看误拦。
- 与现有手册关系：补充 playbook-seo-general.md 第五节（范围被缩小判官看不出来），本条是另一种缩小：内容点被删；新增。

## 2026-12-15 · 选中的目标词是 28 天只有 12 次曝光的长尾词，改后的名次核对也只盯它
- 层级：客户·CTS（单客户候选；选词代码是所有客户共用的）
- 发生了什么：上面那页选的词是 `history of the terracotta warriors`（12 次曝光、平均第 16.7 名，月搜 140 用的是澳洲数据）。同期同页含 army 的词有 82 个、430 次曝光、第 6.9 名；`terracotta warriors history` 同样含 3 个页面词、44 次曝光、第 8.8 名，没被选中。代码先按「命中几个网址词」排、再按曝光排，所以命中多的长尾词压过大词；44 次那个为什么没选中**没有查实**（可能是单页取词只取 50 行、而接口按点击排序，0 点击的词取到哪些不固定，这一点未实测）。改后名次基线是 `not_in_top_n`（前 30 名没有），以后的判定只回答「长尾词进没进前 30」，主力词掉了也看不见。
- 证据：`src/lib/seo-meta/cycle/gate.ts` 的 `deriveTopicMatchedKeyword`；`src/lib/gsc/client.ts` 的 `fetchGscQueriesForPage`；`seo_meta_log` 同上一条（`keyword`、`baseline_rank_status`、`baseline_serp_depth`）；`gsc_query_page_daily` 同上一条（2026-12-15 取数）。
- 建议的规则或检查：①选中词的曝光不到同页最高相关词的某个比例（如四分之一）就跳过或转人工；②改动当时把这一页曝光前 5 的词和名次一起记下，验收时连它们一起比；③核一次单页取词返回的行和归档表是否一致。
- 与现有手册关系：印证 playbook-seo-general.md 第九节陷阱一（别把小词换掉大词），新数字：12 对 430；补充第十四节（验收用目标词排名时，还要看没被选中的主力词）。

## 2026-12-15 · 标题长度检查不算网站自动加的后缀，通过检查的标题上线后是 65 个字符
- 层级：通用·候选（共用检查；目前只有 CTS 一个页面的实例）
- 发生了什么：W51 上线的新标题本身 53 个字符，过了 60 的上限（PR 4206 的完整性检查）；线上页面的 `<title>` 是它再加 ` | CTS Tours`，共 65 个字符。谷歌会不会截掉这一页，本次没查搜索结果，不下结论。
- 证据：https://www.ctstours.co.nz/blog/terracotta-warriors-history 页面源码（2026-12-15 读取）；`src/lib/seo-meta/cycle/title-completeness.ts`（`MAX_TITLE_LENGTH = 60`，只量不带后缀的文字）。
- 建议的规则或检查：长度上限改成「标题 + 这个站实际加的后缀」，后缀按客户配置；或先读线上 `<title>` 算出后缀长度。超了只要求品牌后缀可被截掉、前 60 字符是完整的话，也可以。
- 与现有手册关系：补充 playbook-seo-general.md 第十二节（超过约 60 字符会截断）。

## 2026-12-15 · 连续 8 轮零上线之后出了第 1 页：靠的是修两个卡点，只修一个不够
- 层级：客户·CTS（单客户候选）
- 发生了什么：W41～W46、W49、W50 共 8 轮零上线；W51 上线 1 页。这一页 12-01、12-08 两次卡在「网站文件里标题用双引号、替换程序只认单引号」（PR 4162 修好），W51 首稿又被硬规则拦下，带着理由重写一次后通过（PR 4128）。本轮重写 2 页、救回 1 页。另 1 页 `liziba-station-chongqing-guide` 重写后描述几乎照抄原文（保留了 possibly），判官仍给 0.60；两稿标题都不是原意：首稿超长，二稿「Most Photographed Train」丢了「China's」和「Station」（车站变成了火车）。问题很可能在标题，但判官没给理由，**没法证实**。
- 证据：`cron_run_logs` `job_name like 'seo-meta-cycle-step%'` 2026-12-07 与 12-14 两轮；`seo_meta_log` 总数 66、最新一行 2026-12-14（2026-12-15 取数）；https://github.com/bigbigraydeng-maker/magic-engine/pull/4128 ；https://github.com/bigbigraydeng-maker/magic-engine/pull/4162
- 建议的规则或检查：①周回执按「卡在哪一层」分开计数（改不进文件 / 硬规则 / 判官 / 前置闸门），修完一层立刻能看到下一层；②重写时只改被点名的部分，反馈里分开说标题和描述；标题里的限定词（China's、Station 这类）丢了要算丢事实。
- 与现有手册关系：印证本候选区 11-03 第 2 条、12-01 第 2 条、12-08 第 1、2 条（建议里的前两项已见效）。

## 2026-12-22 · 9 个候选页全部在写新标题之前就失败，一条提案都没有：按「有提案却没上线」做的体检会漏掉这种周
- 层级：客户·CTS（单客户候选；周循环和回执代码是所有客户共用的）
- 发生了什么：W52（12-21）步骤回执都是 `completed`，第 3 步 9 个候选过闸 0 个，第 4 步 `proposals=[]`、`applied=[]`。上一轮 W51 刚上线 1 页，这一轮又回到零。9 个失败原因：受保护页 3（`china-visa-guide-for-new-zealanders`、`china-tours-from-new-zealand`、`china-tours`）、数据文件里找不到 2（`visa-requirements`、`xian-city-wall-travel-guide`）、没有关键词数据 2、没有本页专属关键词 2。本候选区 10-29 第 1 条建议的体检条件是 `proposals>0 且 applied=0`，这一周 `proposals=0`，照那个条件不会报。
- 证据：生产库 `cron_run_logs`，`job_name in ('seo-meta-cycle-step3-prescribed','seo-meta-cycle-step4-applied')`，`started_at` 2026-12-21，`summary.passed` / `failures[]` / `proposals[]`（2026-12-22 取数）。
- 建议的规则或检查：体检条件改成「有候选且 applied=0」，并把「过闸 0 页」单独标出来、附失败原因分布。受保护页和数据文件里找不到的页（本轮 5/9）在选候选时就排除，名额给别的页。
- 与现有手册关系：修正本候选区 10-29 第 1 条的检查条件；印证 11-03 第 1 条建议②（新数字：9/9 生成前失败）。

## 2026-12-22 · 故宫页因为选中了 11 次曝光的词「查不到数据」被整页放弃，同页 321 次曝光的词没有被试
- 层级：客户·CTS（单客户候选；选词和过闸代码是所有客户共用的）
- 发生了什么：`forbidden-city-travel-guide` 11-22 至 12-19 的谷歌搜索里，`forbidden city` 321 次曝光、平均第 8.1 名，`forbidden city guide` 11 次曝光、第 24.9 名。W52 选中后者，关键词接口查不到搜索量和难度，整页跳过；W49（11-30）同样。W50（12-07）这页选中的是 `forbidden city`（月搜 1900）并过了闸。选词先比「命中几个网址词」再比曝光，所以命中 3 个词的小词排在命中 2 个词的大词前面，选中的词查不到数据也不换下一个。W50 那一轮为什么选到了大词，本次没有查实。
- 证据：`src/lib/seo-meta/cycle/gate.ts` 的 `deriveTopicMatchedKeyword`（先按命中词数、再按曝光排序，只取第一个）；生产库 `gsc_query_page_daily`，该页、`day` 2026-11-22～12-19 按词汇总；`cron_run_logs` `job_name='seo-meta-cycle-step3-prescribed'` 11-30、12-07、12-21 的 `failures[]` / `passed[].evidence`（2026-12-22 取数）。
- 建议的规则或检查：选中的词查不到数据时，按顺序试同页下一个主题词（最多 2 到 3 个，控制付费查询次数），或在排序里加曝光下限；回归测试用这组真实数字（321 对 11）。
- 与现有手册关系：印证本候选区 12-15 第 2 条（长尾词压过大词；新后果：不只是盯错词，而是整页放弃）；补充 playbook-seo-general.md 第九节。

## 2026-12-29 · 周循环第 2 周回到零：W53 九个候选 0 过闸，其中 4 页和上周一模一样、本来就改不了
- 层级：客户·CTS（单客户候选；周循环和回执代码是所有客户共用的）
- 发生了什么：W53（12-28）第 3 步 9 个候选过闸 0 个，第 4 步 `proposals=[]`、`applied=[]`，`seo_meta_log` 过去 7 天新增 0 行。9 个失败原因：被「另一个自家页面在排」拦 3、受保护页 2（`china-visa-guide-for-new-zealanders`、`china-tours-from-new-zealand`）、数据文件里找不到 2（`visa-requirements`、`xian-city-wall-travel-guide`）、没有本页专属关键词 2（`sichuan-hot-pot-tradition`、`hongyadong-chongqing`）。受保护页 + 找不到文件的 4 页，和 W52 失败清单里的同名页完全重复（受保护页 W52 还多一个 `china-tours`），连续两周白占名额。W51 过闸 2 页、上线 1 页之后，W52、W53 连续 2 周回到 0 过闸。
- 证据：生产库 `cron_run_logs`，`job_name='seo-meta-cycle-step3-prescribed'` 与 `'seo-meta-cycle-step4-applied'`，`started_at` 2026-12-21 / 2026-12-28 的 `summary.failures[]`、`proposals[]`；`seo_meta_log` `created_at > now()-7 days` 计数 0（2026-12-29 取数）。
- 建议的规则或检查：「受保护页」「数据文件里找不到」在选候选那一步就当黑名单排除（这两类不需要任何付费查询就能判定），名额留给能过闸的页；候选里同一个页面连续 2 周因「改不了」类原因失败，自动从下周候选里剔除并写进回执。
- 与现有手册关系：印证本候选区 12-22 第 1 条建议（新数字：W53 受保护 + 找不到文件共 4/9，其中 4 页与 W52 同名重复）。

## 2026-12-29 · 「另一个自家页面在排」拦截从每周 ≤1 页涨到 3 页，排的都是首页：新一类连锁拦截
- 层级：客户·CTS（单客户候选；目前只在 CTS 看到，是否通用未验证）
- 发生了什么：第 3 步原因 `serp_shows_different_own_page_ranking` 在 W45–W52 每周最多 1 页（W45 `how-many-days-in-chongqing`、W51 `forbidden-city-travel-guide`）；W53 一周就 3 页：`liziba-monorail-chongqing-guide`（词 `chongqing liziba monorail station`）、`liziba-station-chongqing-guide`（`liziba station chongqing`）、`forbidden-city-travel-guide`（`forbidden city guide`），回执详情里在排的「另一个自家页面」都是首页 `https://www.ctstours.co.nz/`。故宫页在 W50 用 `forbidden city` 过了闸，W51、W53 换成 `forbidden city guide` 都被首页拦下。首页排在这些长尾词上，意味着改博客页标题的好处很可能被首页分走；也可能是目标词选得太宽，本次没有查实。
- 证据：生产库 `cron_run_logs`，`job_name='seo-meta-cycle-step3-prescribed'`，2026-11-02 至 2026-12-28 共 7 条记录中含该原因的 `failures[]`（2026-12-29 取数）；W45、W51 为 1 页，W53 为 3 页。
- 建议的规则或检查：选词时若 SERP 里排在前面的是首页，直接换同页下一个主题词（与 12-22 第 2 条「选词查不到数据就换词」做成同一个换词循环），首页占位的页另列为「要先看首页是否该让位」，不当成改标题失败；回归测试用 W53 这 3 页的真实词。
- 与现有手册关系：补充本候选区 11-03 第 3 条（李子坝三页互相拦；这次拦的是首页）；与 12-22 第 2 条共用换词建议。

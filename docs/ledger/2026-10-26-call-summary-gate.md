---
id: 2026-10-26-call-summary-gate
title: 通话 AI 摘要加核对闸：人名必须对得上客人档案、数字必须有依据、被客人自己推翻的「首次去中国」不许写进摘要；不过关就换成由已核实事实拼的句子（PM 说「记录的不准」后查实并修）
status: expired
owner: pm
decided_on: 2026-10-26
source: session:96dc6edf
done_on: 2026-10-26
done_ref: commit:175e9f40d79c73bc706180e7f25febad9f22b294
verify_by: 2026-11-09
verify_how: 合并部署后打一通测试电话（或等下一通真实来电），在客人抽屉的通话记录里看摘要：①不应出现任何人名（提示词已禁止，出现了也会被闸换掉）②摘要里的数字应能在转写或已核实事实里找到③若客人在电话里说了「第一次去X」又说「我去过X」，摘要不应断言「首次」。另可只读回放：拿 telephony_call_analyses 的 summary + telephony_transcripts.body + contacts.display_name 跑 verifySummary，2026-10-22 那通（Sarju Dayal）应判 person_name + customer_characterisation，其余 5 通应放行
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
PM 说上周打电话发现记录不准。查实 2026-10-22 那通（3分12秒，打给 Sarju Dayal）：转写质量很好，错在 AI 摘要——把客人写成「Sergio Dyer」（电话里说错的名字，所以「在不在转写里」这种判法抓不到），又写「首次去中国」，而客人原话是「1st time… I've been to South China, but not Central China」。
根因：facts 每条都要带原话、系统逐字核验（6 通里挡掉 5 条），而 summary 是模型写完**原样入库**，只限字数、没有任何核对；人第一眼看的恰恰是摘要。
做法：新增 `summary-gate.ts` 四道确定性检查（人名必须含客人档案里的名字 / 数字必须在转写或已核实事实里出现 / 判断性描述必须有转写依据且客人没自己推翻 / 长度），不过关就把摘要换成由已核实事实拼出来的句子；同时改提示词禁止写人名与判断性描述，并把被挡掉的事实内容写进回执（原来只留个数）。
两次自己判错、靠真实数据回放才发现：①只跟转写比数字会把「March 20 27th → 2027年3月20日」判成瞎编（那是条有原话的已核实事实）；②一刀切禁「第一次」会把 2026-10-12 那条**正确**的摘要也扔掉。最终在 6 通真实记录上回放：放行 5 条、只拦下真有错的那条。6 处关键判断做了变异测试全部被测试判红；src/lib/telephony 与 src/lib/crm 全量 2559 条绿、类型 0 错。
遗留：已经存着的那条错摘要没有改写（改写要写生产库，等 PM 决定）；闸只在新分析时生效。

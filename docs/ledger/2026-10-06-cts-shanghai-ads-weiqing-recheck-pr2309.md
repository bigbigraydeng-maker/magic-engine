---
id: 2026-10-06-cts-shanghai-ads-weiqing-recheck-pr2309
title: 卫青复核 PR2309（草稿每日核对 + 开的协议）：补了这些再走——状态不是 Meta 实时、没回执就静默跳过、当天没人盯
status: expired
owner: agent
decided_on: 2026-10-06
source: session:d199a7fe
verify_by: 2026-10-13
verify_how: 看上海团方案第 8.5 节第 7、8 条和日检提示词是否补了：三层状态当场问 Meta、账户级兜底告警、回执放在日检读得到的位置、没法证明必须出声；建草稿后第一天日检真跑一次并贴结果。
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
结论：补了这些再走。只读，没动任何 Meta 对象；点名层级和自下而上开的写法可以。
三层状态读的是库里快照（最长 30 小时），不是 Meta 实时；只有花费要求实时，且只到昨天，当天开了当天看不见。
日检找不到草稿回执就静默跳过，等于把没法证明当没事；回执若在执行窗口未合并的分支里，日检根本读不到。
判定函数没有任何地方调用，真正起作用的是日检提示词；函数里 meta_live 是调用方自报，读回失败返回空行也会被判通过。
细节与建议见 docs/audits/2026-10-06-cts-shanghai-ads-weiqing-recheck-pr2309-detail.md

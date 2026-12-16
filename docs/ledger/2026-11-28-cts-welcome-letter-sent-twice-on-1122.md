---
id: 2026-11-28-cts-welcome-letter-sent-twice-on-1122
title: CTS 11-22 早上 71 位新客人收到两封一样的欢迎信：手动补发的一份和每天自动的一份撞在一起，查清原因，修法等 PM 点头
status: done
owner: agent
decided_on: 2026-11-28
source: session:549c3648
verify_by: 2026-12-16
verify_how: "①查 PM 回了「修」没有，没回就保持 decided；②查 contact_touchpoints（source=mailchimp、出站）里 11-22 之后有没有同一位客人 24 小时内收到同一标题的两个活动，应为 0；③看 Mailchimp 12-14 到 12-16 每天早上 8 点的欢迎信批次（名称 auto_e1_batch_ 开头）有没有照常发出，哪天有新客人却没批次，先查 Mailchimp 是不是又扣款失败；不成第一步：把不对的那一项用一句话告诉 PM"
done_on: 2026-11-28
done_ref: doc:docs/ledger/evidence/2026-11-28-cts-welcome-letter-sent-twice-on-1122--fix.md
last_checked: 2026-12-16
check_note: 只读查了 Supabase 连接器能看到的 5 个库（ChinaTravel、rh-control-room、CrazyContent、magic-engine-platform-prod、magic-network），都没有 cron_run_logs 表，生产运行记录读不到，判不了（不是不成）；Mailchimp/contact_touchpoints 也未读到，第②③项未核
---
经过：Mailchimp 扣款失败，11-15 到 11-21 每天早上的欢迎信只建了草稿、没发出去。11-21 夜 PM 付费恢复并回「补发」，126 号窗口把最新一份草稿（活动 47b427cfe1，72 人）排到 11-22 07:30 发；08:03 每天那个表格脚本照常跑，又发了一份（活动 4b915c7aac）给同样的 71 人。
为什么没拦住：表格脚本只认它自己发完才在表格里写的「E1 已发」那一格，别人直接在 Mailchimp 里发的它不知道；Mailchimp 不拦同一人收两个活动；ME 的「7 天 2 封」只管 ME 自己发的信。
核实（只读）：Mailchimp 报告走仓库现有封装读回，两份的 71 位收件人完全重合；11-01 以来只此一次（另 305 位各收 1 封）；ME 自己的欢迎信任务那几天没发信。126 号 11-25 已在它自己的窗口告诉 PM，但它那张记录卡一直在本机、没进主干。
修之前会再发生的两种情况：有人绕过表格脚本手动发欢迎信草稿（当时还有 6 份没发的旧草稿留在 Mailchimp），或者下次停发恢复后又手动补发。表格脚本自己跑不会重复。
PM 11-28 当晚回「修」，已修：6 份旧草稿的收件人改成内部测试分组；表格脚本发信前加了「近 30 天收过欢迎信就跳过」，发不出去时显示失败且不再留下带真实收件人的草稿。细节、复核、验证、回滚见 done_ref 那份文件。规矩仍然有效：停发恢复后不手动补发，脚本第二天早上会自己补齐。

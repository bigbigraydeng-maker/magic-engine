---
id: 2026-12-06-ads-audience-ledger-own-adsets-read-entry
title: 找人台账只算客户自己主页的广告组、页面只给内部员工、只有每周定时才真推；主脑以后只从一个读台账入口取数
status: verified
owner: agent
decided_on: 2026-12-06
source: session:ee0ff441
verify_by: 2026-12-07
verify_how: 查 cron_run_logs 里 job_name=ads-audience-weekly-proposal 在 2026-12-07 新西兰 08:30 之后那条，CTS 那一行的 breakpoints 里有 B1、B3、B7 中至少一条 = 归属切法没把 CTS 自己的组切掉（成）；三条都没有 → 内部员工打开 CTS 的找人台账页看页头有没有「B1、B3、B7）这次不判」：有 = 切多了（不成），没有 = CTS 真把这三处修好了（成）。那天没有运行记录 = 判不了，按另一张卡 2026-12-05-ads-audience-ledger-weekly-first-run 的原因查。
done_on: 2026-12-06
done_ref: commit:40e488812
last_checked: 2026-12-13
check_note: 12-07 那次回执里 B1、B3、B7 都在
verified_ref: doc:docs/ledger/evidence/2026-12-06-ads-audience-ledger-own-adsets-read-entry--2026-12-13.md
---
复审第一轮（子牙 + 魏征）后定的：台账跟成绩单用同一套按主页切法，共用账户整户不读，核实不了标「不全」、B1/B3/B7 不判。
页面只给不限客户的内部管理员；后台 Invoke、手动事件、重跑一律演练，只有定时器叫醒才推 Telegram；没推出去记失败。
163 号窗口做卫青主脑时只读 src/lib/ads-strategy/audience-ledger/read.ts 的 readAudienceLedger，不另拼台账。
12-06 生产库只读手核：CTS 两个账户都只登记给 CTS、广告快照新鲜，切法只去掉已暂停系列里 3 个别家主页的组，在用的 4 个组不受影响。

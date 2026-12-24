---
id: 2026-12-25-tailor-made-day-count-sync
title: 定制行程单的天数不再自相矛盾：同一天被拆成两天会提醒，标题、天数、概述一起改
status: decided
owner: agent
decided_on: 2026-12-25
source: session:eb2fd9c4
verify_by: 2027-01-08
verify_how: "老版 ME 库只读查 12-25 之后 tailor_made_jobs 里 kind=import_file 且 completed 的结果：相邻两天日期相同的为 0 份、写的天数和逐日条数不同的为 0 份算成；样本不足 3 份写「样本不够」顺延；有不合格的先打开那份的 review 看模型有没有提示"
---
起因：CTS4271015 导入时把 10 月 15 日拆成两天，11 天的团印成 12 天；重传也照着旧草稿仍出 12 天。
修复：体检面板查重复日期和天数不符；增删一天时四处天数同步；「用一句话改」能改标题和天数；重传不给模型看旧行程。
数据：PM 12-25 确认 11 天，CTS4271015 已改并读回；去程航班时刻照原文保留，出发日期待员工对机票。

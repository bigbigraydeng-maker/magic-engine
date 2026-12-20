---
id: 2026-11-26-meta-utm-paid-vs-organic
title: 官网表单只有写明付费信号才记成 Facebook 广告线索，自然帖不再被当成广告
status: done
owner: agent
decided_on: 2026-11-26
source: doc:docs/handoffs/2026-11-01-social-agent-handover-97.md
verify_by: 2026-12-03
verify_how: 下一条带来源 facebook、媒介为 organic 或没写媒介的官网表单，联系人来源显示社媒（非广告），不进广告名单导出；媒介为 paid 或 paid_social 的仍记成广告。不改历史数据。
done_on: 2026-11-26
done_ref: pr:3952
last_checked: 2026-12-17
check_note: 判不了：11-26 后官网表单里带 Facebook 信号的只有 2 条（12-15，标着 facebook / organic_social，只有点击编号没有广告编号），库里来源记成 web，不是 meta，所以没被当成广告、不进广告名单；但也没显示成社媒（organic_social）。付费媒介那一半这段时间没有样本。要查网站有没有把 utm 字段单独传进表单
---
自然帖链接也用 utm_source=facebook。旧判断看见这个来源就记成付费，网站一开始把来源传进表单通知，自然线索就会被当成广告线索。
现在付费只认：付费媒介、广告编号、点击编号加广告编号、或即时表单。没有这些信号记成自然社媒。
广告名单「来自广告才算同意」这句没改。自然社媒因为不再被存成广告来源，所以不会新进这份名单。已入库的旧记录不回填。
即时表单仍算广告来源，即使平台另标了自然。这句要人确认。

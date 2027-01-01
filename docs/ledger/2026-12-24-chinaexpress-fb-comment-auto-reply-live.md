---
id: 2026-12-24-chinaexpress-fb-comment-auto-reply-live
title: ChinaExpress 脸书广告留言，机器人每 15 分钟自动回提问；投诉和拿不准的转同事
status: done
owner: pm
decided_on: 2026-12-24
source: session:832904ad
verify_by: 2026-12-31
verify_how: 用 ME 连接器 comments.settings 看 last_polled_at 在一小时内且 last_error 为空；comments.list 找 auto=true 的回复逐条读，没有价格、没有答错、没有重复回同事已回过的算成。一周内没有新提问就写「没有样本，未判」。
done_on: 2026-12-24
done_ref: doc:docs/ledger/evidence/2026-12-24-chinaexpress-fb-comment-auto-reply-live.md
last_checked: 2027-01-01
check_note: 没有样本，未判：1-1 21:31 自动拉取正常、无报错；现有 13 条回复 auto 全为否，12-24 之后没有新的提问类留言（12-27 一条投诉到 12-30 才回）。已过一周观察期，要不要就此收卡由 PM 定
---
PM 看过真实留言样稿后回「发」和「开」。停用办法：ME「评价与评论 → 评论回复 → 设置」关掉自动拉取。
还欠：流程和尺寸重量类问题答不出、币种问题答非所问，见 done_ref。

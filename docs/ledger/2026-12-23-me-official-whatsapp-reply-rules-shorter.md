---
id: 2026-12-23-me-official-whatsapp-reply-rules-shorter
title: ME 官方 WhatsApp 的 AI 回复改短、每次只问一件事，新规则已上线
status: failed
owner: agent
decided_on: 2026-12-23
source: session:89d4957e
done_on: 2026-12-23
done_ref: pr:4367
verify_by: 2026-12-30
verify_how: 只读抽查 2026-12-23 20:30（新西兰时间）之后的 AI 自动回复，满 20 条才判；中文中位数不超过 80 字，且没有同一位客人被索要同样资料 3 次以上算成；不足 20 条写「样本不够」
last_checked: 2026-12-30
check_note: 不成：207 条自动回复中文中位数 49 字达标，但至少 7 段对话同一项资料向同一对方要了 3 次以上
verified_ref: doc:docs/ledger/evidence/2026-12-23-me-official-whatsapp-reply-rules-shorter--2026-12-30.md
---
PM 2026-12-23 在本窗口回「改」。改前 92 条自动回复里 67 条在索要报价类资料，23 段对话有 10 段索要 3 次以上。
上线前用 25 段真实对话试跑（不外发），修 3 处后重跑有问题的几段；上线后已读回设置。之后还没有新客人来信，线上真实效果未验证。
已知限制：需要人定款的对话，AI 只会交给同事，仍要真人接。邮件渠道没开 AI。
旧规则备份和新规则全文在 PM 本机 ~/.claude/me-official-reply-rules/。

---
id: 2026-12-08-crm-post-call-ai-draft-step1
title: 电话聊上了并答应了下一步，AI 自动把那封信写好放进「电话后要发的信」，员工看过放行
status: done
done_on: 2026-12-08
done_ref: pr:4129
owner: pm
decided_on: 2026-12-08
source: doc:docs/specs/2026-12-08-crm-post-call-auto-draft.md
verify_by: 2026-12-18
verify_how: 开关打开满 7 天后查两件事。一、这 7 天里「客人开口了」的电话对应的客人，48 小时内收到销售邮箱来信的比例，高于上线前的约 28% 才算成，样本少于 15 位客人写「样本不够」不判。二、crm_ai_letters 里 surface=post_call 的行数大于 0，且没有一封是没人点放行就发出去的。
last_checked: 2026-12-20
check_note: 12-20 读库：CTS 的 post_call_draft.enabled=false（PM 12-11 本人说这个流程要停）；开关没满 7 天开过，判据不成立。要不要把这张卡收掉由 PM 定
---
PM 12-08 在 76 号窗口回「做」「先做第一步」。这是通话后跟进线五件事里的第一件，只起草不自动发。
开关按客户开（clients.leads_config.post_call_draft.enabled），默认关；数据库要加两列，改动单留给 PM 亲手合。
verify_by 按「12-11 前上线并打开开关」估的；上线晚了要顺延，顺延时改这张卡。
没做完的另有四件：回电时间置顶、5 天没动静第二封、没接通固定信、新客人即时欢迎信。完全没人打的新客人靠邮件跟进，PM 要求每次交付都提醒。

**12-08 进展**：改动单 PR 4129 已合（PM 本人 12-08 07:16 UTC 在网页上合，合并提交 8a743e2）。数据库两列先于合并上了正式库（PM 原话「上库 4129」，07:14 UTC）。CTS 开关仍是关的（正式库读回 `leads_config.post_call_draft` 为空），要等 PM 回话才开。verify_by 从开关打开那天起算 7 天，开晚了就顺延。

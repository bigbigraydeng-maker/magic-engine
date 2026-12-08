---
id: 2026-12-09-crm-catalogue-ask-handed-to-ai
title: CTS 员工留言要目录的客人也交给 AI：发目录后挂「AI 跟进中」，客人一回话就转回员工
status: decided
owner: agent
decided_on: 2026-12-09
source: pm:2026-12-09 统筹窗口转 PM 原话「我们就把这个工作接管过来，让 AI 来发、来跟进，直到对方回信了，然后 human 再 step in」
verify_by: 2026-12-16
verify_how: 查两件事。一、CTS 的 auto_catalogue 设置里 catalogue_asked_to_ai 是 true，「交给 AI 跟进」页上「员工留言要目录」那几行写着「交给 AI」而不是「留在员工名单上」。二、开真发以后，这一类客人发出目录后都挂上了「AI 跟进中」，其中客人回过信、回过电话的都已转回员工；写出数字。没开真发就写「未开真发」，不算失败。
---
统筹 12-09 查了 45 天的通话：提到目录的 135 位客人里，通话后 7 天内员工用 Outlook 发过邮件的只有 59 位（44%），其余 76 位一封没收到。PM 据此决定：留言要目录的客人也交给 AI，跟「没接通」一样。
做法：客户设置 auto_catalogue.catalogue_asked_to_ai（默认 false，只有 true 才生效），打开后「员工留言要目录」的客人发目录后挂「AI 跟进中」。按钮页和每小时自动发走的是同一份名单，所以两边口径一致。
「员工已经用 Outlook 给客人发过邮件就跳过」这条，原来就有：三类都会把自询价以来员工发过一对一邮件、WhatsApp 或 Messenger 消息的客人排除，Outlook 同步进来的发件也算在内。12-09 演练选中的 30 位里，因为这条被挡的是 0 位；12-01 以来留言要目录的 38 位，也都没有员工的 Outlook 发件。
搬到新版要带走的东西：这个开关和它的默认值，写进 docs/ledger/notes/2026-12-08-crm-fixed-letters-missed-and-never-called--carry-to-new-me.md 第一节。

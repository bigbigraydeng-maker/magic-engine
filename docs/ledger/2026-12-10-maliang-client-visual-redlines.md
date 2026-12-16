---
id: 2026-12-10-maliang-client-visual-redlines
title: 马良自动看片能读客户自己的画面红线（首条：CTS 奇异鸟不能有翅膀）
status: decided
owner: agent
decided_on: 2026-12-10
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-20
verify_how: 代码上线后，往 CTS 的 clients.factory_config.review_visual_redlines 写入奇异鸟不能有翅膀那条规矩，然后把已打回的工单 acdd1ef8 的成片重新交给马良看一次。马良判「不过」、理由里出现 REDLINE 才算成。代码没上线或这条规矩没写进去，就判不了。
---
198 号窗口。12-10 PM 否决了上海篇涨粉片（奇异鸟带翅膀），统筹回「加」。
- 共享代码只负责「读规矩、交给看片模型、违反就判不过」。规矩本身写在每个客户自己的配置里（factory_config.review_visual_redlines），共享代码里不出现任何客户名。
- 人工审片用的规矩写在 docs/clients/cts/review-visual-redlines.md，苏东坡和马良的手册都指向它。
- 还没做的：①CTS 那条规矩还没写进数据库，要等代码上线后再写；②后台设置页还不能填这一项，后续要补。
- 搬到新版要带走什么：纯函数 parseVisualRedlines，加上看片提示词里多出的那一段；规矩仍然放在客户配置里。

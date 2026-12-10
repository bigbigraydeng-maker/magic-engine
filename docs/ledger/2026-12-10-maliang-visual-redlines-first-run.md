---
id: 2026-12-10-maliang-visual-redlines-first-run
title: 马良出片检查读客户「画面红线」——上线后第一次自动跑要核对它真的读到了
status: decided
owner: agent
decided_on: 2026-12-10
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-14
verify_how: 查上线后第一条 CTS 工单的马良检查记录（content_work_orders.output 里的马良结果）有没有带上客户画面红线（如「小奇异鸟不许带翅膀」）；成 = 检查输入里出现红线且结论正常；没出现 = 先看 CTS 的 factory_config 有没有写 review_visual_redlines（这条要 PM 点头才写）
---
PR #4156 改了后台出片检查（马良），让它读每个客户自己的画面红线。这个检查只在服务器上、出片完成后自动跑，要用正式的看图模型钥匙，本机当场跑不了，所以上线后第一次自动运行再核。
CTS 的红线值还没写进客户配置（改正式数据，要先问 PM）；没写时检查行为和以前一样。

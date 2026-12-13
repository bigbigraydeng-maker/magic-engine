---
id: 2026-12-11-factory-worker-generates-voiceover
title: 出片程序自己生成英文配音（工单带配音稿），以后配音不用 PM 跑命令
status: verified
owner: agent
decided_on: 2026-12-11
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-13
done_on: 2026-12-11
done_ref: pr:4185
verify_how: 合并后把本机出片程序换到新版，用 CTS 上海篇 sab-route-v2 配音稿下第一张真工单；成 = 工单停在审核页、segments 回执里有 narration.characters、成片有人声；失败写「缺配音密钥」= 出片程序运行环境还没有 ELEVENLABS_API_KEY，要 PM 决定怎么给
last_checked: 2026-12-13
check_note: 工单过了审核、分段回执 narration.characters=281、成片音轨非静音（机器检查，未亲耳听）
verified_ref: doc:docs/ledger/evidence/2026-12-11-factory-worker-generates-voiceover--2026-12-13.md
---
PM 12-11 不想再亲手跑配音命令（统筹转达「找其他解决方案」）。工单 brief.remotion.narration 带配音稿时，出片程序用自己环境里的密钥调一次配音，再按配音时间排字幕和镜头；不带配音稿的工单完全走老路。
每单有字符上限（默认 600，最多 700），超了不调接口；配音稿先过客户口播规则（不报价、禁用词）。
12-11 试跑通过：工单 8c3d784a 出片程序自己生成配音 281 字符，停在审核页，苏东坡审过，已传成脸书草稿（未公开）。

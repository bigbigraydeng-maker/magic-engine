---
id: 2026-12-27-cts-ai-visibility-run-broken
title: CTS 每周 AI 可见度检测其实坏了，等 Ray 定 OpenAI 要不要充值
status: decided
owner: pm
decided_on: 2026-12-27
source: session:3e6786d1
verify_by: 2026-12-29
verify_how: 12-28 早 7 点那轮跑完后，读旧版库里 OpenAI 那一路成功次数；接近 102 次算恢复，仍为 0 就是额度没补。
check_note: 12-28 早上那轮 204 次全失败：OpenAI 没额度，谷歌超限。等 Ray 定充值
---
近两轮报错原文是没有剩余额度；谷歌那一路长期超限；任务常跑到一半断掉。
12-07 那周只成功 4 次，那一周的提及率不要给客户看。
证据和修法在 Dropbox「Magic Engine/今晚补缺_2026-12-27/CTS」的 02 文件。
程序要改的两处：断了能接着跑；成功不到一半记失败并提醒。

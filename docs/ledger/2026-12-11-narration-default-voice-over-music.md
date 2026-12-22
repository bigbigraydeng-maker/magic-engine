---
id: 2026-12-11-narration-default-voice-over-music
title: 配音片默认音量改为人声明显盖过音乐（配音 1.8，音乐压到 0.1）
status: done
owner: pm
decided_on: 2026-12-11
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-18
verify_how: 取合并后第一条没有单独写 gain / duckMusicTo 的配音片，量人声段「人声减音乐」；成 = 不低于 8 dB。出片程序要先换到含本次改动的版本
done_on: 2026-12-11
done_ref: pr:4209
last_checked: 2026-12-22
check_note: 12-22 仍无「合并后第一条没写 gain 的配音片」的量音结果；需出片窗口给片名再量人声减音乐是否≥8dB（连续两晚判不了，交 PM）
---
12-11 查实：旧默认（配音 1，音乐压到 0.25）下音乐和人声一样响甚至更响（实测 -1.5 到 +1.3 LU，上海旧片人声低约 7.7 dB），审查一直没量过音量。
只改没写这两项时的默认值；工单里写了的照旧。当天用 0.08~0.12 / 1.8~2 重出的片实测人声高 11~26 dB。

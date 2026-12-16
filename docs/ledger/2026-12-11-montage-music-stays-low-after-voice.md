---
id: 2026-12-11-montage-music-stays-low-after-voice
title: 配音片结尾音乐不再突然变响（配音结束后音乐继续压低到片尾）
status: verified
owner: agent
decided_on: 2026-12-11
source: session:ae74cb17-7e6d-4f94-b86c-51662a4ea90b
verify_by: 2026-12-14
verify_how: 合并后出片程序换到新版，重出北京+西安配音片；成 = 片尾最后 1.5 秒音量和配音段音乐差不多（volumedetect 差不到 5 dB），不再从约 -29 dB 跳到约 -14 dB
done_on: 2026-12-11
done_ref: pr:4201
verified_ref: doc:docs/ledger/evidence/2026-12-11-montage-music-stays-low-after-voice--2026-12-11.md
last_checked: 2026-12-11
---
苏东坡 12-11 审上海片 8c3d784a 时发现：配音结束后音乐恢复原音量，结尾突然变响，手机外放吓人一跳。169 要求音乐比人声低约 10 dB。
改法：最后一句字幕的压低区间延到片尾，模板其余不变；不带配音的片子不受影响。
2026-12-11 14:20 验过：出片程序新版重出的配音片，片尾最后 1.5 秒音量 -37.0 dB（cbf661ec）、-40.8 dB（475a0eec），不再跳到约 -14 dB。

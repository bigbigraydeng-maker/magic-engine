---
id: 2026-11-30-cts-worklist-accuracy
title: CTS 员工名单修准：回电提醒不再被盖掉或过期不消、语音信箱标出来、旧团建议不显示、发目录页按真实每周封数判断且员工点名的靠前
status: done
owner: agent
decided_on: 2026-11-30
source: session:96dc6edf
verify_by: 2026-12-01
verify_how: 上线后在线上核四件：①今天要联系里 Tessa Ryan、Wayne Toms、Lisa Stowell 不再显示「该回电了」。②Warren / Beverly 通话记录带「语音信箱，没说上话」，Beverly 不再显示 Golden China 建议。③交给 AI 页被上限挡住的客人写着封数和可发日期、不占名额。④交给 AI 页打开用时在 120 秒内。算成：四件都对。不成时第一步：记下哪一件、哪位客人，回滚本次改动单。
done_on: 2026-11-30
done_ref: pr:4014
---
起因：PM 11-30 转 CTS 反馈「周末约了回电的客人系统找不到」，PM 回「修」。
上线前只读试跑（1795 位客人）：7 位退出「该回电了」（Lisa 已说不去、Wayne 原话是圣诞后，其余为到点后已打过或记过），2 位改了说明文字。
没做：非客人（推销 / 同行）混在名单里，要 PM 确认名单后处理。另：11-30 汇报里说 Jai-Jai 的回电是系统编的，复核后看是员工点按钮选的（推断：时间正好等于「下周一上午」按钮），未改。

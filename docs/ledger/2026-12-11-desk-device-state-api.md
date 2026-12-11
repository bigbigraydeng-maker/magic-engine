---
id: 2026-12-11-desk-device-state-api
title: 桌面小精灵的数据接口做好了，设备到货插电就能读到客户今天的线索、花费和未回咨询
status: decided
owner: agent
decided_on: 2026-12-11
source: doc:docs/specs/2026-12-11-desk-device-state-api.md
verify_by: 2026-12-31
verify_how: 设备到货后用一把桌面设备钥匙连续跑 14 天：设备上的今日线索数、花费与后台看板一致；新线索 90 秒内响铃且同一条只响一次；免打扰时段不响；作废钥匙后设备显示钥匙无效。14 天里有一项不成 = 不成；设备没到货写「判不了」。
---

接口 `GET /api/device/v1/state`，规则在 `src/lib/desk-device/state.ts`，数据全部复用现有读数（Meta 表单进线、实时花费采样、目标线索成本、超时未回）。
钥匙复用客户钥匙表，只带 `read:device` 一个权限，在客户设置页「API Key」面板勾选「桌面小精灵设备钥匙」签发。
第一版免打扰和「今天」按新西兰时间，提醒时长和免打扰时段是默认值（120 分钟、21:00–07:00），按客户单独设置是后续事项。
设备程序与接口说明见 `docs/specs/2026-12-11-desk-device-state-api.md`。
